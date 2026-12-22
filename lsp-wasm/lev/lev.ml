module Backend = struct
  type t =
    | Select
    | Poll
end

module Timestamp = struct
  type t = float

  let sleep = Unix.sleepf
  let of_float x = x
  let to_float x = x
end

type events =
  { read : bool
  ; write : bool
  }

type loop =
  { mutable now : float
  ; mutable refs : int
  ; mutable ios : io list
  ; mutable timers : timer list
  ; mutable asyncs : async list
  ; mutable signals : signal list
  }

and io =
  { io_cb : io -> Unix.file_descr -> events -> unit
  ; io_fd : Unix.file_descr
  ; mutable io_events : events
  ; mutable io_active : bool
  }

and timer =
  { t_cb : timer -> unit
  ; mutable after : float
  ; repeat : float
  ; mutable due : float
  ; mutable t_active : bool
  }

and async =
  { a_cb : async -> unit
  ; mutable sent : bool
  ; mutable a_active : bool
  }

and signal =
  { s_cb : signal -> unit
  ; mutable s_active : bool
  }

module Loop = struct
  module Flag = struct
    type t =
      | Backend of Backend.t
      | Auto
      | Noenv
      | Forkcheck
      | Noinotify
      | Signalfd
      | Nosigmask
      | Notimerfd

    module Set = struct
      type nonrec t = t list

      let empty = []
      let singleton x = [ x ]
      let union a b = a @ b
      let mem t x = List.mem x t
    end
  end

  type t = loop

  let create ?flags:_ () =
    { now = Unix.gettimeofday (); refs = 0; ios = []; timers = []; asyncs = []; signals = [] }

  let default = create
  let now t = t.now
  let now_update t = t.now <- Unix.gettimeofday ()
  let destroy _ = ()
  let ref t = t.refs <- t.refs + 1
  let unref t = t.refs <- t.refs - 1

  type run =
    | Once
    | Nowait

  let active t =
    t.refs
    + List.length t.ios
    + List.length t.timers
    + List.length t.asyncs
    + List.length t.signals

  let fire_asyncs t =
    let sent = List.filter (fun a -> a.sent) t.asyncs in
    List.iter
      (fun a ->
        a.sent <- false;
        a.a_cb a)
      sent;
    sent <> []

  let fire_timers t =
    let due = List.filter (fun tm -> tm.due <= t.now) t.timers in
    List.iter
      (fun tm ->
        if tm.repeat > 0. then tm.due <- t.now +. tm.repeat
        else (
          tm.t_active <- false;
          t.timers <- List.filter (fun x -> x != tm) t.timers);
        tm.t_cb tm)
      due;
    due <> []

  let run t mode =
    now_update t;
    if active t <= 0 then `No_more_active_watchers
    else (
      if not (fire_asyncs t || fire_timers t) then (
        let timeout =
          match mode with
          | Nowait -> 0.
          | Once ->
            List.fold_left (fun acc tm -> Float.min acc (Float.max 0. (tm.due -. t.now))) 60. t.timers
        in
        let fds f = List.filter_map (fun io -> if f io.io_events then Some io.io_fd else None) t.ios in
        let r, w =
          match Unix.select (fds (fun e -> e.read)) (fds (fun e -> e.write)) [] timeout with
          | r, w, _ -> r, w
          | exception Unix.Unix_error (Unix.EINTR, _, _) -> [], []
        in
        now_update t;
        List.iter
          (fun io ->
            let read = io.io_events.read && List.mem io.io_fd r
            and write = io.io_events.write && List.mem io.io_fd w in
            if io.io_active && (read || write) then io.io_cb io io.io_fd { read; write })
          t.ios;
        ignore (fire_asyncs t || fire_timers t : bool));
      `Otherwise)

  let rec run_until_done t =
    match run t Once with
    | `No_more_active_watchers -> ()
    | `Otherwise -> run_until_done t
end

module type Watcher = sig
  type t

  val start : t -> Loop.t -> unit
  val is_active : t -> bool
  val is_pending : t -> bool
  val stop : t -> Loop.t -> unit
  val destroy : t -> unit
end

module Io = struct
  module Event = struct
    type t =
      | Read
      | Write

    module Set = struct
      type t = events

      let equal = ( = )

      let mem t = function
        | Read -> t.read
        | Write -> t.write

      let create ?(read = false) ?(write = false) () = { read; write }

      let add t = function
        | Read -> { t with read = true }
        | Write -> { t with write = true }

      let inter a b = { read = a.read && b.read; write = a.write && b.write }
    end
  end

  type t = io

  let create io_cb io_fd io_events = { io_cb; io_fd; io_events; io_active = false }
  let fd t = t.io_fd
  let modify t e = t.io_events <- e

  let start t (l : loop) =
    if not t.io_active then (
      t.io_active <- true;
      l.ios <- t :: l.ios)

  let stop t (l : loop) =
    t.io_active <- false;
    l.ios <- List.filter (fun x -> x != t) l.ios

  let is_active t = t.io_active
  let is_pending _ = false
  let destroy _ = ()
end

module Timer = struct
  type t = timer

  let create ?(repeat = 0.) ~after t_cb = { t_cb; after; repeat; due = 0.; t_active = false }

  let start t (l : loop) =
    t.due <- Unix.gettimeofday () +. t.after;
    if not t.t_active then (
      t.t_active <- true;
      l.timers <- t :: l.timers)

  let stop t (l : loop) =
    t.t_active <- false;
    l.timers <- List.filter (fun x -> x != t) l.timers

  let is_active t = t.t_active
  let is_pending _ = false
  let destroy _ = ()
  let remaining t (l : loop) = Float.max 0. (t.due -. l.now)

  let again t l =
    if t.repeat > 0. then (
      t.after <- t.repeat;
      start t l)
    else stop t l
end

module Signal = struct
  type t = signal

  let create s_cb ~signal:_ = { s_cb; s_active = false }

  let start t (l : loop) =
    if not t.s_active then (
      t.s_active <- true;
      l.signals <- t :: l.signals)

  let stop t (l : loop) =
    t.s_active <- false;
    l.signals <- List.filter (fun x -> x != t) l.signals

  let is_active t = t.s_active
  let is_pending _ = false
  let destroy _ = ()
end

module Async = struct
  type t = async

  let create a_cb = { a_cb; sent = false; a_active = false }

  let start t (l : loop) =
    if not t.a_active then (
      t.a_active <- true;
      l.asyncs <- t :: l.asyncs)

  let stop t (l : loop) =
    t.a_active <- false;
    l.asyncs <- List.filter (fun x -> x != t) l.asyncs

  let send t _ = t.sent <- true
  let pending t = t.sent
  let is_active t = t.a_active
  let is_pending t = t.sent
  let destroy _ = ()
end

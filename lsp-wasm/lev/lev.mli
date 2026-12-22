(** The part of lev (libev bindings) that lev-fiber uses, on Unix.select *)

module Backend : sig
  type t =
    | Select
    | Poll
end

module Timestamp : sig
  type t

  val sleep : t -> unit
  val of_float : float -> t
  val to_float : t -> float
end

module Loop : sig
  module Flag : sig
    type t =
      | Backend of Backend.t
      | Auto
      | Noenv
      | Forkcheck
      | Noinotify
      | Signalfd
      | Nosigmask
      | Notimerfd

    module Set : sig
      type elt := t
      type t

      val empty : t
      val singleton : elt -> t
      val union : t -> t -> t
      val mem : t -> elt -> bool
    end
  end

  type t

  val now : t -> Timestamp.t
  val default : ?flags:Flag.Set.t -> unit -> t
  val create : ?flags:Flag.Set.t -> unit -> t
  val destroy : t -> unit
  val now_update : t -> unit

  type run =
    | Once
    | Nowait

  val run : t -> run -> [ `No_more_active_watchers | `Otherwise ]
  val run_until_done : t -> unit
  val ref : t -> unit
  val unref : t -> unit
end

module type Watcher = sig
  type t

  val start : t -> Loop.t -> unit
  val is_active : t -> bool
  val is_pending : t -> bool
  val stop : t -> Loop.t -> unit
  val destroy : t -> unit
end

module Io : sig
  module Event : sig
    type t =
      | Read
      | Write

    module Set : sig
      type t
      type event

      val equal : t -> t -> bool
      val mem : t -> event -> bool
      val create : ?read:bool -> ?write:bool -> unit -> t
      val add : t -> event -> t
      val inter : t -> t -> t
    end
    with type event := t
  end

  include Watcher

  val fd : t -> Unix.file_descr
  val modify : t -> Event.Set.t -> unit
  val create : (t -> Unix.file_descr -> Event.Set.t -> unit) -> Unix.file_descr -> Event.Set.t -> t
end

module Timer : sig
  include Watcher

  val create : ?repeat:float -> after:float -> (t -> unit) -> t
  val remaining : t -> Loop.t -> Timestamp.t
  val again : t -> Loop.t -> unit
end

module Signal : sig
  include Watcher

  val create : (t -> unit) -> signal:int -> t
end

module Async : sig
  include Watcher

  val create : (t -> unit) -> t
  val send : t -> Loop.t -> unit
  val pending : t -> bool
end

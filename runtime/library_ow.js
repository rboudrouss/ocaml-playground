addToLibrary({
  $owErr__deps: ['$ERRNO_CODES'],
  $owErr: (r) => (typeof r === 'string' ? -ERRNO_CODES[r] : r),

  ow_js_spawn__deps: ['$owErr'],
  ow_js_spawn__sig: 'ippiii',
  ow_js_spawn__async: ASYNCIFY == 1 ? 'auto' : true,
  ow_js_spawn: async (blob, len, fd0, fd1, fd2) =>
    owErr(await Module['owProc'].spawn(HEAPU8.slice(blob, blob + len), [fd0, fd1, fd2])),

  ow_js_wait_child__sig: 'ii',
  ow_js_wait_child__async: ASYNCIFY == 1 ? 'auto' : true,
  ow_js_wait_child: async (pid) => {
    await Module['owProc'].waitChild(pid);
    return 0;
  },

  ow_js_reap__deps: ['$owErr'],
  ow_js_reap__sig: 'iip',
  ow_js_reap: (pid, status) => {
    var r = Module['owProc'].reap(pid);
    if (r === null) return 0;
    if (typeof r === 'string') return owErr(r);
    HEAP32[status >> 2] = r.code;
    return r.pid;
  },

  ow_js_would_block__sig: 'iii',
  ow_js_would_block: (fd, events) => (Module['owProc'] && Module['owProc'].wouldBlock(fd, events) ? 1 : 0),

  ow_js_wait_fds__sig: 'ipppi',
  ow_js_wait_fds__async: ASYNCIFY == 1 ? 'auto' : true,
  ow_js_wait_fds: async (fds, events, n, timeout) => {
    var list = [];
    for (var i = 0; i < n; i++) list.push([HEAP32[(fds >> 2) + i], HEAP16[(events >> 1) + i]]);
    return (await Module['owProc'].waitFds(list, timeout)) ? 1 : 0;
  },

  ow_js_pipe__deps: ['$owErr'],
  ow_js_pipe__sig: 'ipi',
  ow_js_pipe: (fds, flags) => {
    var r = Module['owProc'].pipe(flags);
    if (typeof r === 'string') return owErr(r);
    HEAP32[fds >> 2] = r[0];
    HEAP32[(fds >> 2) + 1] = r[1];
    return 0;
  },

  ow_js_getpid__sig: 'i',
  ow_js_getpid: () => (Module['owProc'] ? Module['owProc'].pid : 1),

  ow_js_getppid__sig: 'i',
  ow_js_getppid: () => (Module['owProc'] ? Module['owProc'].ppid : 0),

  ow_js_sigaction__sig: 'vii',
  ow_js_sigaction: (sig, handled) => { if (Module['owProc']) Module['owProc'].setHandled(sig, handled); },

  ow_js_take_signal__sig: 'i',
  ow_js_take_signal: () => (Module['owProc'] ? Module['owProc'].takeSignal() : 0),

  ow_js_poll__sig: 'i',
  ow_js_poll: () => (Module['owProc'] && Module['owProc'].shouldYield() ? 1 : 0),

  ow_js_yield__sig: 'v',
  ow_js_yield__async: ASYNCIFY == 1 ? 'auto' : true,
  ow_js_yield: async () => { await Module['owProc'].yield(); },

  ow_js_adapt_primitive__deps: ['$addFunction', '$getWasmTableEntry'],
  ow_js_adapt_primitive__sig: 'pp',
  ow_js_adapt_primitive: (p) => {
    var f = getWasmTableEntry(p);
    return f && f.length === 0 ? addFunction((unit) => f(), {{{ MEMORY64 ? "'jj'" : "'ii'" }}}) : p;
  },

  ow_js_kill__deps: ['$owErr'],
  ow_js_kill__sig: 'iii',
  ow_js_kill: (pid, sig) => owErr(Module['owProc'].kill(pid, sig)),

#if ASYNCIFY == 1
  $owFork__deps: ['$Asyncify', '$stackSave', '$stackRestore', '$runtimeKeepalivePush'],
  $owFork__postset: "Module['owFork'] = owFork;",
  $owFork: {
    original(index) {
      for (var original of Asyncify.funcWrappers.keys()) if (original.name === index) return original;
    },
    snapshot(sp) {
      var data = Asyncify.currData;
      var id = {{{ makeGetValue('data', C_STRUCTS.asyncify_data_s.rewind_id, 'i32') }}};
      var original = Asyncify.callStackIdToFunc.get(id);
      return { memory: HEAPU8.slice(), sp, data, id, index: original.name, args: {{{ MEMORY64 ? 'Asyncify.rewindArguments.get(original)' : 'null' }}} };
    },
    whenDone() {
      return Asyncify.currData ? Asyncify.whenDone() : null;
    },
    resume(snap) {
      var grow = snap.memory.length - wasmMemory.buffer.byteLength;
      if (grow > 0) wasmMemory.grow(grow / {{{ WASM_PAGE_SIZE }}});
      updateMemoryViews();
      HEAPU8.set(snap.memory);
      stackRestore(snap.sp);
      var original = owFork.original(snap.index);
      Asyncify.callstackFuncToId.set(original, snap.id);
      Asyncify.callStackIdToFunc.set(snap.id, original);
      Asyncify.callStackId = Math.max(Asyncify.callStackId, snap.id + 1);
#if MEMORY64
      Asyncify.rewindArguments.set(original, snap.args);
#endif
      Asyncify.currData = snap.data;
      Asyncify.handleSleepReturnValue = 0;
      return new Promise((resolve, reject) => {
        Asyncify.asyncPromiseHandlers = { resolve, reject };
        runtimeKeepalivePush();
        Asyncify.state = Asyncify.State.Rewinding;
        _asyncify_start_rewind(snap.data);
        var r;
        try {
          r = Asyncify.doRewind(snap.data);
        } catch (e) {
          Asyncify.asyncPromiseHandlers = null;
          reject(e);
          return;
        }
        if (!Asyncify.currData && Asyncify.asyncPromiseHandlers) {
          Asyncify.asyncPromiseHandlers = null;
          resolve(r);
        }
      });
    },
  },

  __wrap_fork__deps: ['$owFork'],
  __wrap_fork__async: true,
  __wrap_fork: () => Asyncify.handleSleep((wakeUp) => {
    var sp = stackSave();
    Promise.resolve().then(async () => {
      var r;
      try { r = await Module['owProc'].fork(owFork.snapshot(sp)); } catch (e) { r = 'EAGAIN'; }
      if (typeof r === 'string') r = -1;
      wakeUp(r);
    });
  }),

  __wrap_vfork__deps: ['__wrap_fork'],
  __wrap_vfork__async: true,
  __wrap_vfork: () => ___wrap_fork(),
#endif
});

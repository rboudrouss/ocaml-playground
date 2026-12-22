addToLibrary({
  $owErr__deps: ['$ERRNO_CODES'],
  $owErr: (r) => (typeof r === 'string' ? -ERRNO_CODES[r] : r),

  ow_js_spawn__deps: ['$owErr'],
  ow_js_spawn__sig: 'ippiii',
  ow_js_spawn__async: true,
  ow_js_spawn: async (blob, len, fd0, fd1, fd2) =>
    owErr(await Module['owProc'].spawn(HEAPU8.slice(blob, blob + len), [fd0, fd1, fd2])),

  ow_js_wait_child__sig: 'ii',
  ow_js_wait_child__async: true,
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
  ow_js_wait_fds__async: true,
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

  ow_js_kill__deps: ['$owErr'],
  ow_js_kill__sig: 'iii',
  ow_js_kill: (pid, sig) => owErr(Module['owProc'].kill(pid, sig)),
});

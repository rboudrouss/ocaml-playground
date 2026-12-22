Module['preRun'] = [].concat(Module['preRun'] || [], function () {
  if (Module['owProc']) Module['owProc'].preRun(Module, FS, ENV);
});
Module['onRuntimeInitialized'] = (function (next) {
  return function () {
    // ocamlrun then reads the bytecode named by its first argument
    try {
      FS.readdir('/ocaml').forEach(function (f) { if (f !== '.' && f !== '..') FS.unlink('/ocaml/' + f); });
    } catch (e) {}
    if (Module['owProc']) Module['owProc'].runtimeInitialized(Module, FS);
    if (next) next();
  };
})(Module['onRuntimeInitialized']);

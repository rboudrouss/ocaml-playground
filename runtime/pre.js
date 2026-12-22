Module['preRun'] = [].concat(Module['preRun'] || [], function () {
  if (Module['owProc']) Module['owProc'].preRun(Module, FS, ENV);
});
Module['onRuntimeInitialized'] = (function (next) {
  return function () {
    if (Module['owGeneric']) try {
      FS.readdir('/ocaml').forEach(function (f) { if (f !== '.' && f !== '..') FS.unlink('/ocaml/' + f); });
    } catch (e) {}
    for (var name in wasmImports) if (name.startsWith('__wrap_')) wasmImports[name.slice(7)] = wasmImports[name];
    if (Module['owProc']) Module['owProc'].runtimeInitialized(Module, FS);
    if (next) next();
  };
})(Module['onRuntimeInitialized']);

import { useRef, useState } from "react";
import { AboutPanel } from "./app/AboutPanel";
import { ActivityBar, type SidePanel } from "./app/ActivityBar";
import { BootScreen } from "./app/BootScreen";
import { Dock, Sheet, type SheetName } from "./app/Dock";
import { Packages } from "./app/Packages";
import { SessionBadge } from "./app/SessionBadge";
import { BusyStatus, ProjectActions, ReplActions, ServerStatus, TopBar, UpgradeButton } from "./app/TopBar";
import { useUpdate } from "./app/serviceWorker";
import { useBoot } from "./app/useBoot";
import { useJobs } from "./app/useJobs";
import { type Mode, useMode } from "./app/useMode";
import { usePackages } from "./app/usePackages";
import { useProxy } from "./app/useProxy";
import { useSession } from "./app/useSession";
import { KeyBar } from "./editor/KeyBar";
import { WORK } from "./files/paths";
import type { Diagnostic } from "./kernel/diagnostics";
import { useLanguageServer } from "./kernel/useLanguageServer";
import { BottomPanel } from "./project/BottomPanel";
import { Examples } from "./project/Examples";
import { FileTree } from "./project/FileTree";
import { ImportDialog } from "./project/ImportDialog";
import { ProjectView } from "./project/ProjectView";
import { useBottomPanel } from "./project/useBottomPanel";
import { useBuild } from "./project/useBuild";
import { useFileActions } from "./project/useFileActions";
import { useImports } from "./project/useImports";
import { useKernelSync } from "./project/useKernelSync";
import { useProblems } from "./project/useProblems";
import { useTerminal } from "./project/useTerminal";
import { useWorkspace } from "./project/useWorkspace";
import { Repl, type ReplHandle } from "./repl/Repl";
import { SCRATCH, SCRATCH_FILE } from "./repl/scratch";
import { ShareDialog } from "./share/ShareDialog";
import { link, temporary } from "./share/link";
import { Notices } from "./ui/Notices";
import { Sash } from "./ui/Sash";
import { fileDrop } from "./ui/fileDrop";
import { useKeyboard } from "./ui/useKeyboard";
import { useLineWrap } from "./ui/useLineWrap";
import { useMobile } from "./ui/useMobile";
import { useNotices } from "./ui/useNotices";
import { usePersisted } from "./ui/usePersisted";
import { useTheme } from "./ui/useTheme";

const noDiagnostics: Diagnostic[] = [];

export function App() {
  const mobile = useMobile();
  const typing = useKeyboard(mobile);
  const wrap = useLineWrap() || mobile;
  const { theme, setTheme, toggleTheme } = useTheme();
  const { notices, notify, dismiss } = useNotices();
  const [proxy, setProxy] = useProxy(notify);
  const { mode, setMode, inRepl, replOpened } = useMode(mobile);
  const newVersion = useUpdate();

  const { busy, idle, hold, exclusive } = useJobs();
  const workspace = useWorkspace();
  const bottom = useBottomPanel(hold);
  const packages = usePackages(bottom.exec, notify);
  const server = useLanguageServer();
  const { diagnostics, recheck, buildProjects, saveAndCheck, build, buildExecutable } = useBuild({ workspace, bottom, idle, exclusive });
  const { terminal, toplevel, run } = useTerminal({ workspace, bottom, idle, buildExecutable });
  const problems = useProblems({ workspace, fromServer: server.diagnostics, fromBuild: diagnostics });
  const fileActions = useFileActions(workspace, notify);
  const imports = useImports({ workspace, notify, installPackages: packages.install, buildProjects });

  const repl = useRef<ReplHandle>(null);
  const [replRunning, setReplRunning] = useState(false);
  const { keep, leave, upgrade } = useSession({ workspace, repl, inRepl, notify });
  const { status, settled, progress } = useBoot({ workspace, server, proxy, mobile, buildProjects, packages, notify });
  useKernelSync({ workspace, settled, onPackages: packages.changed, recheck });

  const [side, setSide] = usePersisted<SidePanel | null>("ocaml-playground-side", "files", !link.embed);
  const [sideWidth, setSideWidth] = usePersisted("ocaml-playground-side-width", 260);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [dialog, setDialog] = useState<"share" | "import" | null>(null);
  const closeDialog = () => setDialog(null);

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    if (next === "project") workspace.refresh();
  };
  const saveRepl = async () => { await repl.current?.save(); };
  const downloadSession = async () => {
    if (!inRepl) return fileActions.download(WORK, true);
    await saveRepl();
    await fileActions.download(SCRATCH_FILE, false);
  };

  if (status !== "ready") {
    return (
      <div className="boot">
        <BootScreen failed={status === "error"} message={progress} />
        <Notices notices={notices} onClose={dismiss} />
      </div>
    );
  }

  const panels: Record<SidePanel, React.ReactNode> = {
    files: (
      <FileTree tree={workspace.tree} active={workspace.active} onOpen={workspace.open} onRefresh={workspace.refreshTree}
        onNewFile={fileActions.createFile} onNewFolder={fileActions.createFolder} onDelete={fileActions.remove} onRename={fileActions.rename}
        onMove={fileActions.move} onDownload={fileActions.download}
        onImportFiles={imports.importFiles} onImportDropped={imports.importDropped} onImportRepo={() => setDialog("import")} />
    ),
    packages: <Packages busy={busy} fetchingIndex={packages.fetchingIndex} runOpam={packages.opam} version={packages.version} />,
    examples: <Examples onOpen={imports.openExample} onCopied={(text) => notify(text)} />,
    about: <AboutPanel temporary={temporary} theme={theme} setTheme={setTheme} proxy={proxy} setProxy={setProxy} version={packages.version} />,
  };
  const panel = inRepl && (side === "files" || side === "examples") ? null : side;
  const classes = ["app", link.embed && "embed", mobile && "mobile", typing && "typing", typing === "editor" && "typing-code"];

  return (
    <div className={classes.filter(Boolean).join(" ")} {...(link.embed ? {} : fileDrop((items) => imports.importDropped(WORK, items)))}>
      <TopBar mobile={mobile} inRepl={inRepl} onMode={switchMode} onShare={() => setDialog("share")}
        actions={inRepl
          ? <ReplActions running={replRunning} primary={mobile} onRun={() => repl.current?.run()} onStop={() => repl.current?.stop()} />
          : <ProjectActions busy={busy} onBuild={build} onRun={run} onToplevel={() => toplevel()} />}>
        {busy && <BusyStatus compact={mobile} />}
        <ServerStatus state={server.state} compact={mobile} />
        {newVersion && <UpgradeButton compact={mobile} onUpgrade={upgrade} />}
        {temporary && !link.embed && <SessionBadge repl={inRepl} compact={mobile} onKeep={keep} onDownload={downloadSession} onLeave={leave} />}
      </TopBar>
      <div className="main">
        {!link.embed && !mobile && <ActivityBar inRepl={inRepl} open={side} onOpen={setSide} theme={theme} onToggleTheme={toggleTheme} />}
        {!link.embed && !mobile && panel && (
          <>
            <div className="side" style={{ width: sideWidth }}>{panels[panel]}</div>
            <Sash axis="x" size={sideWidth} min={160} max={() => 700} onResize={setSideWidth} />
          </>
        )}
        {replOpened && (
          <Repl ref={repl} visible={inRepl} stacked={mobile} dark={theme === "dark"} wrap={wrap} lspDiags={server.diagnostics[SCRATCH_FILE] ?? noDiagnostics}
            autoRun={link.mode === "repl" && link.files} packagesVersion={packages.version} exclusive={exclusive} notify={notify}
            onEdited={workspace.markEdited} onPackages={packages.changed} onRunning={setReplRunning} />
        )}
        <ProjectView visible={!inRepl} workspace={workspace} problems={problems} dark={theme === "dark"} wrap={wrap}
          onSave={saveAndCheck} onBuild={build} onRun={run} onEvaluate={toplevel}>
          <BottomPanel panel={bottom} problems={problems} terminal={terminal} theme={theme} />
        </ProjectView>
      </div>
      {typing === "editor" && <KeyBar />}
      {mobile && !link.embed && !typing && <Dock open={sheet} onOpen={setSheet} theme={theme} onToggleTheme={toggleTheme} />}
      {mobile && sheet && <Sheet onClose={() => setSheet(null)}>{panels[sheet]}</Sheet>}
      {dialog === "share" && (inRepl
        ? <ShareDialog key="repl" repl active={SCRATCH_FILE} project={SCRATCH} origins={[]} prepare={saveRepl} onClose={closeDialog} />
        : <ShareDialog key="project" active={workspace.active} project={workspace.projectOf(workspace.active)} origins={workspace.origins} prepare={workspace.saveAll} onClose={closeDialog} />)}
      {dialog === "import" && <ImportDialog proxy={proxy} onClose={closeDialog} onImport={imports.importRepository} />}
      <Notices notices={notices} onClose={dismiss} />
    </div>
  );
}

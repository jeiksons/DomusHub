import {useEffect, useState} from 'react';
import {CamerasModule, type MonitorTab} from './components/CamerasModule';
import {ClimateModule} from './components/ClimateModule';
import {FastApiServerModule} from './components/FastApiServerModule';
import {LightingModule} from './components/LightingModule';
import {MediaModule} from './components/MediaModule';
import {OfflineIndicator} from './components/OfflineIndicator';
import {OverviewModule} from './components/OverviewModule';
import {RecordingsModule} from './components/RecordingsModule';
import {RoutinesModule} from './components/RoutinesModule';
import {Sidebar} from './components/Sidebar';
import {StorageModule} from './components/StorageModule';
import {TopBar} from './components/TopBar';
import {useHubConnection} from './hooks/useHubConnection';
import type {MotionEvent, NavSection} from './types/hub';

export default function App() {
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem('domushub-theme') === 'dark' ? 'dark' : 'light';
    }
    return 'light';
  });
  const [customServerUrl, setCustomServerUrl] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return window.localStorage.getItem('domushub-server-url') ?? '';
    }
    return '';
  });

  const [showAddClimateModal, setShowAddClimateModal] = useState(false);
  const [showAddLightingModal, setShowAddLightingModal] = useState(false);
  const [showAddCameraModal, setShowAddCameraModal] = useState(false);
  const [camerasTab, setCamerasTab] = useState<MonitorTab>('mosaic');
  const [showExportRangeModal, setShowExportRangeModal] = useState(false);
  const [recordingsCameraFilter, setRecordingsCameraFilter] = useState<string>('all');
  const [pendingMotionJump, setPendingMotionJump] = useState<MotionEvent | null>(null);
  const [showCreateRoutineModal, setShowCreateRoutineModal] = useState(false);

  const handleOpenMotionInTimeline = (ev: MotionEvent) => {
    setRecordingsCameraFilter(ev.cameraId);
    setPendingMotionJump(ev);
    setCamerasTab('recordings');
    setActiveSection('cameras');
  };

  const {
    state,
    loading,
    error,
    wsStatus,
    busyIds,
    refreshState,
    sendClimateCommand,
    addClimateDevice,
    updateClimateDevice,
    deleteClimateDevice,
    getClimateSuggestedSubnet,
    scanClimateOnLan,
    getSmartThingsStatus,
    fetchSmartThingsDevices,
    fetchSmartThingsDetails,
    syncSmartThingsDevices,
    sendLightingCommand,
    addLightingDevice,
    deleteLightingDevice,
    sendMediaCommand,
    updateCameraConfig,
    captureCameraSnapshot,
    getCameraLiveFrameUrl,
    getLiveWsUrl,
    addCameraDevice,
    deleteCameraDevice,
    deleteMotionEvent,
    clearMotionEvents,
    getMotionSnapshotUrl,
    classifyPendingMotionEvents,
    updateMotionEventCategory,
    fetchMotionClassifyStatus,
    batchRecordCameras,
    switchCameraQuality,
    sendCameraPtz,
    createMosaicPlan,
    updateMosaicPlan,
    deleteMosaicPlan,
    createEmap,
    updateEmap,
    deleteEmap,
    uploadEmapImage,
    deleteEmapImage,
    getSuggestedSubnet,
    scanCamerasOnLan,
    fetchStorageStatus,
    fetchAvailableDisks,
    activateStorageDisk,
    mountStorageDisk,
    formatAndMountStorageDisk,
    grantStorageDiskAccess,
    updateStorageConfig,
    updateCameraStorage,
    runStorageCleanup,
    cleanStorageCache,
    purgeCameraRecordings,
    fetchRecordings,
    probeRecording,
    getRecordingStreamUrl,
    getRecordingThumbnailUrl,
    getRecordingDownloadUrl,
    deleteRecordingFile,
    downloadRecordingClip,
    exportRecordingRange,
    createRoutine,
    updateRoutine,
    deleteRoutine,
    runRoutine,
  } = useHubConnection(customServerUrl);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('domushub-theme', theme);
  }, [theme]);

  const handleApplyServerUrl = (url: string) => {
    setCustomServerUrl(url);
    window.localStorage.setItem('domushub-server-url', url);
  };

  const getPrimaryAction = (): {label: string; onClick: () => void} => {
    switch (activeSection) {
      case 'climate':
        return {
          label: 'Novo Ar-Condicionado',
          onClick: () => setShowAddClimateModal(true),
        };
      case 'lighting':
        return {
          label: 'Novo Dispositivo',
          onClick: () => setShowAddLightingModal(true),
        };
      case 'routines':
        return {
          label: 'Nova Rotina',
          onClick: () => setShowCreateRoutineModal(true),
        };
      case 'cameras':
        if (camerasTab === 'recordings') {
          return {
            label: 'Exportar Intervalo',
            onClick: () => setShowExportRangeModal(true),
          };
        }
        return {
          label: 'Nova Câmera',
          onClick: () => setShowAddCameraModal(true),
        };
      case 'recordings':
        return {
          label: 'Exportar Intervalo',
          onClick: () => setShowExportRangeModal(true),
        };
      case 'storage':
        return {
          label: 'Ver Gravações',
          onClick: () => {
            setRecordingsCameraFilter('all');
            setCamerasTab('recordings');
            setActiveSection('cameras');
          },
        };
      case 'fastapi':
        return {
          label: 'Baixar rules.json',
          onClick: () => {
            if (!state) return;
            const blob = new Blob([JSON.stringify(state.routines, null, 2)], {
              type: 'application/json',
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'rules.json';
            a.click();
            URL.revokeObjectURL(url);
          },
        };
      default:
        return {
          label: 'Nova Rotina',
          onClick: () => {
            setActiveSection('routines');
            setShowCreateRoutineModal(true);
          },
        };
    }
  };

  const primaryAction = getPrimaryAction();

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        wsStatus={wsStatus}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          activeSection={activeSection}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          primaryActionLabel={primaryAction.label}
          onPrimaryAction={primaryAction.onClick}
        />

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-8 sm:py-8">
          {error && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200">
              <span>Falha na comunicação com o servidor central: {error}</span>
              <button
                type="button"
                onClick={refreshState}
                className="rounded-md bg-red-700 px-3 py-1.5 font-medium text-white hover:bg-red-800 whitespace-nowrap"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {loading || !state ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              {Array.from({length: 4}).map((_, idx) => (
                <div
                  key={idx}
                  className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                />
              ))}
            </div>
          ) : (
            <>
              {activeSection === 'overview' && (
                <OverviewModule
                  state={state}
                  onNavigate={setActiveSection}
                  onRunRoutine={runRoutine}
                  onToggleLight={(id, power) => sendLightingCommand(id, {power})}
                  onToggleClimate={(id, power) => sendClimateCommand(id, {power})}
                  onGetMotionSnapshotUrl={getMotionSnapshotUrl}
                  onOpenMotionEvents={() => {
                    setCamerasTab('events');
                    setActiveSection('cameras');
                  }}
                  onOpenMotionInTimeline={handleOpenMotionInTimeline}
                />
              )}

              {activeSection === 'climate' && (
                <ClimateModule
                  devices={state.climate}
                  busyIds={busyIds}
                  showAddModal={showAddClimateModal}
                  onOpenAddModal={() => setShowAddClimateModal(true)}
                  onCloseAddModal={() => setShowAddClimateModal(false)}
                  onCommand={sendClimateCommand}
                  onAddDevice={addClimateDevice}
                  onUpdateDevice={updateClimateDevice}
                  onDeleteDevice={deleteClimateDevice}
                  onGetSuggestedSubnet={getClimateSuggestedSubnet}
                  onScanNetwork={scanClimateOnLan}
                  onGetSmartThingsStatus={getSmartThingsStatus}
                  onFetchSmartThingsDevices={fetchSmartThingsDevices}
                  onFetchSmartThingsDetails={fetchSmartThingsDetails}
                  onSyncSmartThingsDevices={syncSmartThingsDevices}
                />
              )}

              {activeSection === 'lighting' && (
                <LightingModule
                  devices={state.lighting}
                  busyIds={busyIds}
                  showAddModal={showAddLightingModal}
                  onOpenAddModal={() => setShowAddLightingModal(true)}
                  onCloseAddModal={() => setShowAddLightingModal(false)}
                  onCommand={sendLightingCommand}
                  onAddDevice={addLightingDevice}
                  onDeleteDevice={deleteLightingDevice}
                />
              )}

              {activeSection === 'media' && (
                <MediaModule
                  devices={state.media}
                  busyIds={busyIds}
                  onCommand={sendMediaCommand}
                />
              )}

              {activeSection === 'cameras' && (
                <CamerasModule
                  cameras={state.cameras}
                  mosaicPlans={state.mosaicPlans ?? []}
                  emaps={state.emaps ?? []}
                  motionEvents={state.motionEvents ?? []}
                  eventLogs={state.logs}
                  busyIds={busyIds}
                  activeTab={camerasTab}
                  onChangeTab={setCamerasTab}
                  showAddModal={showAddCameraModal}
                  onOpenAddModal={() => setShowAddCameraModal(true)}
                  onCloseAddModal={() => setShowAddCameraModal(false)}
                  onUpdateConfig={updateCameraConfig}
                  onCaptureSnapshot={captureCameraSnapshot}
                  onGetLiveFrameUrl={getCameraLiveFrameUrl}
                  onGetLiveWsUrl={getLiveWsUrl}
                  onAddCamera={addCameraDevice}
                  onDeleteCamera={deleteCameraDevice}
                  onDeleteMotionEvent={deleteMotionEvent}
                  onClearMotionEvents={clearMotionEvents}
                  onGetMotionSnapshotUrl={getMotionSnapshotUrl}
                  onClassifyPendingMotion={classifyPendingMotionEvents}
                  onUpdateMotionCategory={updateMotionEventCategory}
                  onFetchMotionClassifyStatus={fetchMotionClassifyStatus}
                  onBatchRecord={batchRecordCameras}
                  onSwitchQuality={switchCameraQuality}
                  onSendPtz={sendCameraPtz}
                  onCreateMosaic={createMosaicPlan}
                  onUpdateMosaic={updateMosaicPlan}
                  onDeleteMosaic={deleteMosaicPlan}
                  onCreateEmap={createEmap}
                  onUpdateEmap={updateEmap}
                  onDeleteEmap={deleteEmap}
                  onUploadEmapImage={uploadEmapImage}
                  onDeleteEmapImage={deleteEmapImage}
                  onGetSuggestedSubnet={getSuggestedSubnet}
                  onScanNetwork={scanCamerasOnLan}
                  onViewRecordings={(camId) => {
                    setRecordingsCameraFilter(camId);
                    setCamerasTab('recordings');
                  }}
                  onOpenMotionInTimeline={handleOpenMotionInTimeline}
                  recordingsContent={
                    <RecordingsModule
                      cameras={state.cameras}
                      motionEvents={state.motionEvents ?? []}
                      busyIds={busyIds}
                      initialCameraId={recordingsCameraFilter}
                      initialMotionEvent={pendingMotionJump}
                      onConsumeInitialMotionEvent={() => setPendingMotionJump(null)}
                      onGetMotionSnapshotUrl={getMotionSnapshotUrl}
                      showExportModal={showExportRangeModal}
                      onOpenExportModal={() => setShowExportRangeModal(true)}
                      onCloseExportModal={() => setShowExportRangeModal(false)}
                      onFetchRecordings={fetchRecordings}
                      onProbeRecording={probeRecording}
                      onGetStreamUrl={getRecordingStreamUrl}
                      onGetThumbnailUrl={getRecordingThumbnailUrl}
                      onGetDownloadUrl={getRecordingDownloadUrl}
                      onDeleteRecording={deleteRecordingFile}
                      onDownloadClip={downloadRecordingClip}
                      onExportRange={exportRecordingRange}
                    />
                  }
                />
              )}

              {activeSection === 'storage' && (
                <StorageModule
                  busyIds={busyIds}
                  onFetchStatus={fetchStorageStatus}
                  onFetchDisks={fetchAvailableDisks}
                  onUseDisk={activateStorageDisk}
                  onMountDisk={mountStorageDisk}
                  onFormatAndMountDisk={formatAndMountStorageDisk}
                  onGrantDiskAccess={grantStorageDiskAccess}
                  onUpdateConfig={updateStorageConfig}
                  onUpdateCameraStorage={updateCameraStorage}
                  onRunCleanup={runStorageCleanup}
                  onCleanCache={cleanStorageCache}
                  onPurgeCameraRecordings={purgeCameraRecordings}
                  onViewCameraRecordings={(camId) => {
                    setRecordingsCameraFilter(camId);
                    setCamerasTab('recordings');
                    setActiveSection('cameras');
                  }}
                />
              )}

              {activeSection === 'routines' && (
                <RoutinesModule
                  state={state}
                  busyIds={busyIds}
                  showCreateModal={showCreateRoutineModal}
                  onOpenCreateModal={() => setShowCreateRoutineModal(true)}
                  onCloseCreateModal={() => setShowCreateRoutineModal(false)}
                  onCreateRoutine={createRoutine}
                  onUpdateRoutine={updateRoutine}
                  onDeleteRoutine={deleteRoutine}
                  onRunRoutine={runRoutine}
                />
              )}

              {activeSection === 'fastapi' && (
                <FastApiServerModule
                  customServerUrl={customServerUrl}
                  onApplyServerUrl={handleApplyServerUrl}
                />
              )}
            </>
          )}
        </main>
      </div>
      <OfflineIndicator />
    </div>
  );
}

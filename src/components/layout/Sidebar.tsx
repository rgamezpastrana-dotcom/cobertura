import type { ComponentType } from 'react';
import {
  BarChart3,
  Download,
  Eye,
  EyeOff,
  GitCompare,
  Globe2,
  Grid2x2,
  Layers,
  MapPin,
  Radar,
  SlidersHorizontal,
  Trees,
  Waves,
} from 'lucide-react';
import { BASEMAPS } from '../../config/basemaps';
import { GEOCOVER_MODULES } from '../../config/modules';
import { useGeoCover } from '../../context/GeoCoverContext';
import type { BasemapId, ModuleId } from '../../types/geospatial';
import { ChangeAnalysisControls } from '../modules/ChangeAnalysisControls';
import { DynamicWorldControls } from '../modules/DynamicWorldControls';
import { ExportResultsControls } from '../modules/ExportResultsControls';
import { GlobalLandCoverControls } from '../modules/GlobalLandCoverControls';
import { LandscapeEcologyControls } from '../modules/LandscapeEcologyControls';
import { MexicoVegetationControls } from '../modules/MexicoVegetationControls';
import { PendingModuleNotice } from '../modules/PendingModuleNotice';
import { SpectralIndicesControls } from '../modules/SpectralIndicesControls';
import { StudyAreaControls } from '../modules/StudyAreaControls';
import { TerritorialStatsControls } from '../modules/TerritorialStatsControls';

const MODULE_ICONS: Record<ModuleId, ComponentType<{ className?: string }>> = {
  'study-area': MapPin,
  'mexico-vegetation': Trees,
  'global-landcover': Globe2,
  'dynamic-world': Waves,
  'territorial-stats': BarChart3,
  'change-analysis': GitCompare,
  'spectral-indices': Radar,
  'landscape-ecology': Grid2x2,
  'export-results': Download,
};

export function Sidebar() {
  const {
    activeModuleId,
    setActiveModuleId,
    sidebarTab,
    setSidebarTab,
    isSidebarOpen,
    basemapId,
    setBasemapId,
    basemapOpacity,
    setBasemapOpacity,
    layers,
    toggleLayerVisibility,
    setLayerOpacity,
  } = useGeoCover();

  if (!isSidebarOpen) {
    return null;
  }

  const activeModule =
    GEOCOVER_MODULES.find((m) => m.id === activeModuleId) ?? GEOCOVER_MODULES[0];

  return (
    <aside
      aria-label="Panel lateral de controles y módulos"
      className="absolute inset-y-0 left-0 z-20 flex h-full w-80 max-w-[88vw] shrink-0 flex-col border-r border-[#D6DFD8] bg-white shadow-lg lg:static lg:max-w-none lg:shadow-none"
    >
      {/* Segmented Switcher: Módulos | Capas */}
      <div className="shrink-0 border-b border-[#D6DFD8] bg-[#F4F6F4] p-2">
        <div
          className="grid grid-cols-2 gap-1 bg-[#E5ECE7] p-1"
          role="tablist"
          aria-label="Secciones del panel de controles"
        >
          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'modules'}
            onClick={() => setSidebarTab('modules')}
            className={`flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              sidebarTab === 'modules'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Módulos (9)</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={sidebarTab === 'layers'}
            onClick={() => setSidebarTab('layers')}
            className={`flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              sidebarTab === 'layers'
                ? 'bg-white text-[#1B4332] shadow-xs'
                : 'text-[#4B5D51] hover:text-[#17231B]'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Capas y base</span>
          </button>
        </div>
      </div>

      {/* Tab Content */}
      {sidebarTab === 'modules' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* 9-Module Navigation List */}
          <nav
            aria-label="Módulos principales de GeoCOVER"
            className="gis-scroll shrink-0 overflow-y-auto border-b border-[#D6DFD8] p-2"
            style={{ maxHeight: '35%' }}
          >
            <ul className="space-y-0.5">
              {GEOCOVER_MODULES.map((mod) => {
                const Icon = MODULE_ICONS[mod.id];
                const isSelected = mod.id === activeModuleId;
                const isPending = mod.status === 'pending';

                return (
                  <li key={mod.id}>
                    <button
                      type="button"
                      onClick={() => setActiveModuleId(mod.id)}
                      aria-current={isSelected ? 'page' : undefined}
                      className={`flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition-colors ${
                        isSelected
                          ? 'bg-[#E6F0EA] font-semibold text-[#1B4332]'
                          : 'text-[#17231B] hover:bg-[#F4F6F4]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="w-4 shrink-0 font-mono text-[11px] tabular-nums text-[#6C7D72]">
                          {mod.order}.
                        </span>
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            isSelected ? 'text-[#1B4332]' : 'text-[#6C7D72]'
                          }`}
                        />
                        <span className="truncate">{mod.title}</span>
                      </span>

                      {isPending && (
                        <span className="shrink-0 text-[10px] font-normal text-[#7A542E]">
                          Pendiente
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* Active Module Control Pane */}
          <div className="gis-scroll min-h-0 flex-1 overflow-y-auto p-4">
            <div className="mb-3 flex items-baseline justify-between gap-2 border-b border-[#EDF1EE] pb-2">
              <h2 className="font-display text-sm font-semibold text-[#17231B]">
                {activeModule.order}. {activeModule.title}
              </h2>
            </div>

            {activeModule.id === 'study-area' ? (
              <StudyAreaControls />
            ) : activeModule.id === 'mexico-vegetation' ? (
              <MexicoVegetationControls />
            ) : activeModule.id === 'global-landcover' ? (
              <GlobalLandCoverControls />
            ) : activeModule.id === 'dynamic-world' ? (
              <DynamicWorldControls />
            ) : activeModule.id === 'territorial-stats' ? (
              <TerritorialStatsControls />
            ) : activeModule.id === 'change-analysis' ? (
              <ChangeAnalysisControls />
            ) : activeModule.id === 'spectral-indices' ? (
              <SpectralIndicesControls />
            ) : activeModule.id === 'landscape-ecology' ? (
              <LandscapeEcologyControls />
            ) : activeModule.id === 'export-results' ? (
              <ExportResultsControls />
            ) : (
              <PendingModuleNotice module={activeModule} compact />
            )}
          </div>
        </div>
      ) : (
        /* Layers & Basemaps Manager */
        <div className="gis-scroll min-h-0 flex-1 overflow-y-auto p-4 space-y-5">
          {/* Authorized Basemaps */}
          <section aria-labelledby="sidebar-basemaps-heading">
            <h2
              id="sidebar-basemaps-heading"
              className="font-display text-xs font-semibold text-[#17231B]"
            >
              Mapas base autorizados
            </h2>
            <div className="mt-2.5 space-y-2">
              {BASEMAPS.map((bm) => {
                const selected = basemapId === bm.id;
                return (
                  <button
                    key={bm.id}
                    type="button"
                    onClick={() => setBasemapId(bm.id as BasemapId)}
                    className={`w-full border p-2.5 text-left transition-colors ${
                      selected
                        ? 'border-[#1B4332] bg-[#E6F0EA]'
                        : 'border-[#D6DFD8] bg-white hover:border-[#9EB0A3] hover:bg-[#FAFBF9]'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          selected ? 'text-[#1B4332]' : 'text-[#17231B]'
                        }`}
                      >
                        {bm.name}
                      </span>
                      <span className="text-[10px] text-[#6C7D72]">
                        {bm.provider} · Z máx. {bm.maxZoom}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-[#4B5D51]">
                      {bm.description}
                    </p>
                    <p className="mt-1 text-[10px] text-[#6C7D72]">
                      Atribución: {bm.plainAttribution}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Basemap Opacity Control */}
            <div className="mt-3 border border-[#E5ECE7] bg-[#FAFBF9] p-2.5">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-[#4B5D51]">
                  Transparencia del mapa base
                </span>
                <span className="font-mono text-[11px] tabular-nums text-[#17231B]">
                  {Math.round(basemapOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={basemapOpacity}
                onChange={(e) => setBasemapOpacity(Number(e.target.value))}
                aria-label="Transparencia del mapa base"
                className="gis-slider w-full"
              />
            </div>
          </section>

          {/* Overlay & Thematic Layers */}
          <section
            aria-labelledby="sidebar-layers-heading"
            className="border-t border-[#D6DFD8] pt-4"
          >
            <h2
              id="sidebar-layers-heading"
              className="font-display text-xs font-semibold text-[#17231B]"
            >
              Capas vectoriales y temáticas
            </h2>
            <p className="mt-1 text-[11px] text-[#6C7D72]">
              Sincronizadas con el estado global y el control de capas del visor.
            </p>

            <div className="mt-3 space-y-2.5">
              {layers.map((layer) => {
                const isPending = layer.status === 'pending';
                return (
                  <div
                    key={layer.id}
                    className={`border p-2.5 ${
                      isPending
                        ? 'border-[#E5ECE7] bg-[#F8FAF8]'
                        : 'border-[#D6DFD8] bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-medium leading-snug ${
                            isPending ? 'text-[#6C7D72]' : 'text-[#17231B]'
                          }`}
                        >
                          {layer.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-[#6C7D72]">
                          {layer.provider}
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => toggleLayerVisibility(layer.id)}
                        aria-label={
                          layer.visible
                            ? `Ocultar ${layer.name}`
                            : `Mostrar ${layer.name}`
                        }
                        className={`flex h-7 w-7 shrink-0 items-center justify-center border transition-colors ${
                          isPending
                            ? 'cursor-not-allowed border-[#E5ECE7] text-[#B0BEB4]'
                            : layer.visible
                              ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
                              : 'border-[#D6DFD8] bg-white text-[#6C7D72] hover:text-[#17231B]'
                        }`}
                      >
                        {layer.visible ? (
                          <Eye className="h-3.5 w-3.5" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>

                    {!isPending && (
                      <div className="mt-2.5 flex items-center gap-2">
                        <span className="text-[10px] text-[#6C7D72]">
                          Opacidad
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={layer.opacity}
                          disabled={!layer.visible}
                          onChange={(e) =>
                            setLayerOpacity(layer.id, Number(e.target.value))
                          }
                          aria-label={`Opacidad de ${layer.name}`}
                          className="gis-slider flex-1 disabled:opacity-40"
                        />
                        <span className="w-8 text-right font-mono text-[10px] tabular-nums text-[#4B5D51]">
                          {Math.round(layer.opacity * 100)}%
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </aside>
  );
}

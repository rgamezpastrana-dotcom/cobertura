import { useState } from 'react';
import { DrawEditTool } from './study-area/DrawEditTool';
import { SiteBufferTool } from './study-area/SiteBufferTool';
import { VectorImportTool } from './study-area/VectorImportTool';
import { VerifiedBoundariesTool } from './study-area/VerifiedBoundariesTool';

type StudyAreaTab = 'site-buffer' | 'draw' | 'import' | 'boundaries';

const TABS: Array<{ id: StudyAreaTab; label: string }> = [
  { id: 'site-buffer', label: 'Sitio' },
  { id: 'draw', label: 'Dibujar' },
  { id: 'import', label: 'Importar' },
  { id: 'boundaries', label: 'Unidades' },
];

export function StudyAreaControls() {
  const [activeTab, setActiveTab] = useState<StudyAreaTab>('site-buffer');

  return (
    <div className="space-y-3.5">
      {/* 4-Tool Segmented Bar */}
      <div
        className="grid grid-cols-4 gap-1 bg-[#E5ECE7] p-1"
        role="tablist"
        aria-label="Herramientas de selección del área de estudio"
      >
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.id)}
              className={`px-1.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-white text-[#1B4332] shadow-xs'
                  : 'text-[#4B5D51] hover:text-[#17231B]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Active Tool Pane */}
      <div>
        {activeTab === 'site-buffer' && <SiteBufferTool />}
        {activeTab === 'draw' && <DrawEditTool />}
        {activeTab === 'import' && (
          <VectorImportTool
            onSwitchToBuffer={() => setActiveTab('site-buffer')}
          />
        )}
        {activeTab === 'boundaries' && (
          <VerifiedBoundariesTool
            onSwitchToImport={() => setActiveTab('import')}
          />
        )}
      </div>
    </div>
  );
}

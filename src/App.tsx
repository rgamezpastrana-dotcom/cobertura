import { AnalysisProvider } from './context/AnalysisContext';
import { DynamicWorldProvider } from './context/DynamicWorldContext';
import { ExportProvider } from './context/ExportContext';
import { GeoCoverProvider } from './context/GeoCoverContext';
import { LandCoverProvider } from './context/LandCoverContext';
import { LandscapeProvider } from './context/LandscapeContext';
import { MexicoVegetationProvider } from './context/MexicoVegetationContext';
import { SpectralProvider } from './context/SpectralContext';
import { Header } from './components/layout/Header';
import { ResultsPanel } from './components/layout/ResultsPanel';
import { Sidebar } from './components/layout/Sidebar';
import { GeoMap } from './components/map/GeoMap';
import { AoiPdfReportModal } from './components/modules/AoiPdfReportModal';

export default function App() {
  return (
    <GeoCoverProvider>
      <MexicoVegetationProvider>
        <LandCoverProvider>
          <DynamicWorldProvider>
            <AnalysisProvider>
              <SpectralProvider>
                <LandscapeProvider>
                  <ExportProvider>
                    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#F4F6F4] text-[#17231B]">
                      <Header />
                      <main className="relative flex min-h-0 flex-1 overflow-hidden">
                        <Sidebar />
                        <section
                          aria-label="Área cartográfica principal"
                          className="relative flex min-h-0 min-w-0 flex-1"
                        >
                          <GeoMap />
                        </section>
                        <ResultsPanel />
                      </main>
                      <AoiPdfReportModal />
                    </div>
                  </ExportProvider>
                </LandscapeProvider>
              </SpectralProvider>
            </AnalysisProvider>
          </DynamicWorldProvider>
        </LandCoverProvider>
      </MexicoVegetationProvider>
    </GeoCoverProvider>
  );
}

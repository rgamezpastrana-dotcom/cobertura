import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { useGeoCover } from '../../context/GeoCoverContext';

export function Header() {
  const {
    isSidebarOpen,
    toggleSidebar,
    isResultsOpen,
    toggleResults,
  } = useGeoCover();

  return (
    <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-6 border-b border-[#D6DFD8] bg-white px-4">
      {/* Zone 1: Brand Identity + Requested Subtitle */}
      <div className="flex min-w-0 items-center gap-3">
        <div
          className="flex h-8 w-8 shrink-0 items-center justify-center bg-[#1B4332] text-white"
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 24 24"
            className="h-4.5 w-4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polygon points="12 3 21 8.5 12 14 3 8.5 12 3" />
            <polyline points="3 13 12 18.5 21 13" />
            <polyline points="3 17.5 12 22 21 17.5" />
          </svg>
        </div>

        <div className="flex min-w-0 items-baseline gap-2.5">
          <h1 className="font-display text-base font-bold tracking-tight text-[#17231B] whitespace-nowrap shrink-0">
            GeoCOVER
          </h1>
          <span
            className="hidden text-[#C7D3CA] md:inline"
            aria-hidden="true"
          >
            ·
          </span>
          <p className="hidden truncate text-xs text-[#4B5D51] md:block">
            Vegetación, uso del suelo y dinámica de la cobertura terrestre
          </p>
        </div>
      </div>

      {/* Zone 2: Workspace Panel Toggles */}
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-pressed={isSidebarOpen}
          title={isSidebarOpen ? 'Ocultar panel de controles' : 'Mostrar panel de controles'}
          className={`flex h-9 items-center gap-1.5 border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            isSidebarOpen
              ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
              : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:bg-[#F4F6F4] hover:text-[#17231B]'
          }`}
        >
          {isSidebarOpen ? (
            <PanelLeftClose className="h-4 w-4" />
          ) : (
            <PanelLeftOpen className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">Controles</span>
        </button>

        <button
          type="button"
          onClick={toggleResults}
          aria-pressed={isResultsOpen}
          title={isResultsOpen ? 'Ocultar panel de resultados' : 'Mostrar panel de resultados'}
          className={`flex h-9 items-center gap-1.5 border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            isResultsOpen
              ? 'border-[#1B4332] bg-[#E6F0EA] text-[#1B4332]'
              : 'border-[#D6DFD8] bg-white text-[#4B5D51] hover:bg-[#F4F6F4] hover:text-[#17231B]'
          }`}
        >
          {isResultsOpen ? (
            <PanelRightClose className="h-4 w-4" />
          ) : (
            <PanelRightOpen className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">Resultados</span>
        </button>
      </div>
    </header>
  );
}

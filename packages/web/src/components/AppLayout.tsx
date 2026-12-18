import { Outlet, useMatches } from '@tanstack/react-router'
import { TooltipProvider } from './ui/tooltip'
import { Sidebar } from './Sidebar'

/** Fixed sidebar + main area. Pages render their own headers. */
export function AppLayout() {
  // routes opt into the full main-area width via staticData: { wide: true }
  const wide = useMatches().some((m) => (m.staticData as { wide?: boolean }).wide)
  return (
    <TooltipProvider>
      <div
        className="flex h-full overflow-hidden bg-background"
        data-mac-window={/Macintosh.*Electron\//.test(navigator.userAgent) || undefined}
      >
        <Sidebar />
        <main className="min-w-0 flex-1 overflow-y-auto">
          {/* gutter collapses on narrow windows so wide tables get the room instead */}
          <div className={`px-[5px] py-6 xl:px-8 xl:py-8${wide ? '' : ' mx-auto max-w-4xl'}`}>
            <Outlet />
          </div>
        </main>
      </div>
    </TooltipProvider>
  )
}

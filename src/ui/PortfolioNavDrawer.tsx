const destinations = ['Profile', 'Projects', 'Skills', 'Contact']

interface PortfolioNavDrawerProps {
  open: boolean
  activeDestination: string
  onNavigate: (destination: string) => void
}

export function PortfolioNavDrawer({
  open,
  activeDestination,
  onNavigate,
}: PortfolioNavDrawerProps) {
  return (
    <aside
      id="portfolio-navigation"
      className={`portfolio-nav-drawer${open ? ' is-open' : ''}`}
      aria-hidden={!open}
    >
      <nav aria-label="Portfolio sections">
        {destinations.map((destination) => (
          <button
            key={destination}
            type="button"
            tabIndex={open ? 0 : -1}
            className={activeDestination === destination ? 'is-active' : undefined}
            onClick={() => onNavigate(destination)}
          >
            {destination}
          </button>
        ))}
      </nav>
    </aside>
  )
}

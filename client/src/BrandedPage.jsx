import { useEffect } from 'react'
import './BrandedPage.css'

// Wraps a page in an agency's branding: its colours (as CSS variables that
// buttons and headings use), its logo or name at the top, and the optional
// "Powered by" line at the bottom.
//
// branding: from the server ({ displayName, color, onColor, accentText, logoUrl, showPoweredBy }).
function BrandedPage({ branding, className = '', children }) {
  useEffect(() => {
    if (branding) document.title = branding.displayName
  }, [branding])

  if (!branding) return <div className={className}>{children}</div>

  const style = {
    '--brand': branding.color,
    '--on-brand': branding.onColor,
    '--brand-text': branding.accentText,
  }

  return (
    <div className={`branded ${className}`} style={style}>
      <header className="brand-header">
        {branding.logoUrl ? (
          <img className="brand-logo" src={branding.logoUrl} alt={branding.displayName} />
        ) : (
          <span className="brand-name">{branding.displayName}</span>
        )}
      </header>
      {children}
      {branding.showPoweredBy && <footer className="powered-by">Powered by Flurry Systems</footer>}
    </div>
  )
}

export default BrandedPage

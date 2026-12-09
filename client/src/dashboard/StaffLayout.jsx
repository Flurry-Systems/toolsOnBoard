import { Link, Outlet } from 'react-router'
import { ROLE_LABELS } from '../format.js'
import { FLURRY_SUPPORT_EMAIL, supportMailto } from '../support.js'
import './Dashboard.css'

// The top bar shared by every staff page; the page itself renders in <Outlet />.
function StaffLayout({ user, onLogout }) {
  return (
    <div className="dashboard">
      <header className="topbar">
        <Link to="/" className="topbar-home">
          <p className="eyebrow">Onboarding</p>
          <p className="topbar-org">{user.organization_name}</p>
        </Link>
        <div className="topbar-user">
          <span>
            {user.full_name} · {ROLE_LABELS[user.role]}
          </span>
          {user.role === 'admin' && (
            <Link to="/settings" className="button button-secondary button-small">
              Agency settings
            </Link>
          )}
          <button className="button button-secondary button-small" onClick={onLogout}>
            Log out
          </button>
        </div>
      </header>
      <main className="dashboard-body">
        <Outlet />
      </main>
      {/* Admins and managers run the app for their agency; they get help from us. */}
      {(user.role === 'admin' || user.role === 'manager') && (
        <footer className="staff-footer">
          Need help? Contact Flurry Systems at{' '}
          <a href={supportMailto(user.organization_name)}>{FLURRY_SUPPORT_EMAIL}</a>
        </footer>
      )}
    </div>
  )
}

export default StaffLayout

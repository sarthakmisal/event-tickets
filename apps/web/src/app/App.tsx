import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { Role } from '@et/shared';
import { DemoDock } from '../demo/DemoDock';
import { BookingPage } from '../features/public/BookingPage';
import { BookPage } from '../features/site/BookPage';
import { EventPage } from '../features/site/EventPage';
import { ExplorePage } from '../features/site/ExplorePage';
import { HomePage } from '../features/site/HomePage';
import { TicketPage } from '../features/public/TicketPage';
import { ForgotPasswordPage, ResetPasswordPage } from '../features/auth/PasswordPages';
import { PrivacyPage, RefundsPage, TermsPage } from '../features/site/PolicyPages';
import { LoginPage } from '../features/auth/LoginPage';
import { useAuth } from './auth';

/** The panel's code is fetched only when someone signs in, so ticket buyers never download it. */
const panel = () => import('./panel');
const lazyPage = <K extends keyof Awaited<ReturnType<typeof panel>>>(name: K) =>
  lazy(() => panel().then((m) => ({ default: m[name] })));
const Shell = lazyPage('Shell');
const DashboardPage = lazyPage('DashboardPage');
const EventDetailPage = lazyPage('EventDetailPage');
const EventsPage = lazyPage('EventsPage');
const ScannerPage = lazyPage('ScannerPage');
const BookingsPage = lazyPage('BookingsPage');
const CashSalePage = lazyPage('CashSalePage');
const PrintPage = lazyPage('PrintPage');
const PayoutsPage = lazyPage('PayoutsPage');
const MessagesPage = lazyPage('MessagesPage');
const OrganisersPage = lazyPage('OrganisersPage');
const OrganiserDetailPage = lazyPage('OrganiserDetailPage');
const TeamPage = lazyPage('TeamPage');

/** Signed-in area: redirects to /login, and bounces roles away from pages they cannot use. */
function Protected({ roles, children }: { roles?: Role[]; children: JSX.Element }) {
  const { user } = useAuth();
  if (user === undefined) return <div className="empty">Loading…</div>;
  if (user === null) return <Navigate to="/login" replace />;
  if (roles && !roles.includes(user.role))
    return <Navigate to={user.role === 'GATE_STAFF' ? '/admin/gate' : '/admin'} replace />;
  return children;
}

const PANEL: Role[] = ['OWNER', 'ORGANISER'];

/** A new page starts at its top; filters that only change the address keep their place. */
function ScrollToTop() {
  const { pathname } = useLocation();
  // Braces matter: newer browsers return a promise here, and React would take it for a clean-up.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

export function App() {
  return (
    <>
      <ScrollToTop />
      <Suspense fallback={<div className="empty">Loading…</div>}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/refunds" element={<RefundsPage />} />

          {/* the public site, no login */}
          <Route path="/" element={<HomePage />} />
          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/explore/:category" element={<ExplorePage />} />
          <Route path="/e" element={<Navigate to="/explore" replace />} />
          <Route path="/e/:id" element={<EventPage />} />
          <Route path="/e/:id/book" element={<BookPage />} />
          <Route path="/b/:id" element={<BookingPage />} />
          <Route path="/t/:code" element={<TicketPage />} />

          {/* outside the panel's frame, so only the tickets are printed */}
          <Route
            path="/admin/bookings/:id/print"
            element={
              <Protected roles={PANEL}>
                <PrintPage />
              </Protected>
            }
          />
          <Route
            path="/admin"
            element={
              <Protected>
                <Shell />
              </Protected>
            }
          >
            <Route
              index
              element={
                <Protected roles={PANEL}>
                  <DashboardPage />
                </Protected>
              }
            />
            <Route
              path="organisers"
              element={
                <Protected roles={['OWNER']}>
                  <OrganisersPage />
                </Protected>
              }
            />
            <Route
              path="organisers/:id"
              element={
                <Protected roles={['OWNER']}>
                  <OrganiserDetailPage />
                </Protected>
              }
            />
            <Route
              path="events"
              element={
                <Protected roles={PANEL}>
                  <EventsPage />
                </Protected>
              }
            />
            <Route
              path="events/:id"
              element={
                <Protected roles={PANEL}>
                  <EventDetailPage />
                </Protected>
              }
            />
            <Route
              path="events/:id/sell"
              element={
                <Protected roles={['ORGANISER']}>
                  <CashSalePage />
                </Protected>
              }
            />
            <Route
              path="bookings"
              element={
                <Protected roles={PANEL}>
                  <BookingsPage />
                </Protected>
              }
            />
            <Route
              path="payouts"
              element={
                <Protected roles={PANEL}>
                  <PayoutsPage />
                </Protected>
              }
            />
            <Route
              path="team"
              element={
                <Protected roles={PANEL}>
                  <TeamPage />
                </Protected>
              }
            />
            <Route
              path="messages"
              element={
                <Protected roles={PANEL}>
                  <MessagesPage />
                </Protected>
              }
            />
            <Route path="gate" element={<ScannerPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <DemoDock />
    </>
  );
}

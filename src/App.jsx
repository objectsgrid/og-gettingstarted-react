import { useCallback, useEffect, useMemo, useState } from 'react';
import { GoogleLogin } from '@react-oauth/google';
import { CANCELLED, cancel, config, getEvent, listReservations, reserve, seatKey, seatsOf, signIn, whoAmI } from './api.js';

// The hall: one section, rows A to E, eight seats each. The Event's maximumAttendeeCapacity matches it (40).
const SECTION = 'Floor';
const ROWS = ['A', 'B', 'C', 'D', 'E'];
const SEATS_PER_ROW = 8;

// Lists follow writes by a second or two: what this page just reserved or cancelled is shown from ObjectsGrid's
// answer until the list agrees, or for at most this long.
const RECENT_MS = 30000;

// agrees tells whether a list already shows a Reservation as this page last wrote it.
function agrees(list, reservation) {
  const listed = list.some((r) => r.id === reservation.id);
  return reservation.reservationStatus === CANCELLED ? !listed : listed;
}

// The payload of a JWT, unverified: only to read the issuer and subject the app looks its account up by.
function claimsOf(idToken) {
  const payload = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(payload));
}

function newNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function loadSession() {
  try {
    return JSON.parse(sessionStorage.getItem('session')) || null;
  } catch {
    return null;
  }
}

export default function App() {
  const [event, setEvent] = useState(null);
  const [reservations, setReservations] = useState([]);
  const [recent, setRecent] = useState([]); // [{reservation, at}]: this page's writes the list may not show yet
  const [session, setSession] = useState(loadSession); // {token, userId, person, name}
  const [selected, setSelected] = useState([]);
  const [nonce, setNonce] = useState(newNonce);
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);

  // a token is good for an hour: past it (UNAUTHENTICATED), sign in again. Other 401s are the access policy's
  // refusals, shown as they are.
  const fail = useCallback((error) => {
    if (error.code === 'UNAUTHENTICATED' && session) {
      sessionStorage.removeItem('session');
      setSession(null);
      setMessage({ kind: 'info', text: 'Your sign-in expired. Sign in again to reserve.' });
      return;
    }
    setMessage({ kind: 'error', text: error.message });
  }, [session]);

  const refresh = useCallback(async () => {
    try {
      const current = await getEvent(session?.token);
      setEvent(current);
      const list = await listReservations(current.at_id, session?.token);
      setReservations(list);
      setRecent((now) => now.filter(({ reservation, at }) => Date.now() - at < RECENT_MS && !agrees(list, reservation)));
    } catch (error) {
      fail(error);
    }
  }, [session, fail]);

  // others reserve too: look again every five seconds
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  // the list, with this page's own writes it doesn't show yet; cancelled ones left out
  const shown = useMemo(() => {
    const byId = new Map(reservations.map((r) => [r.id, r]));
    for (const { reservation } of recent) {
      byId.set(reservation.id, reservation);
    }
    return [...byId.values()].filter((r) => r.reservationStatus !== CANCELLED);
  }, [reservations, recent]);

  const remember = (reservation) => setRecent((now) => [...now, { reservation, at: Date.now() }]);

  const taken = useMemo(() => {
    const seats = new Map();
    for (const reservation of shown) {
      for (const seat of seatsOf(reservation)) {
        seats.set(seat, reservation.meta?.createdBy === session?.userId ? 'mine' : 'taken');
      }
    }
    return seats;
  }, [shown, session]);

  const mine = shown.filter((r) => session && r.meta?.createdBy === session.userId);

  async function onGoogle({ credential }) {
    setBusy(true);
    setMessage(null);
    try {
      const token = await signIn(credential, nonce);
      const claims = claimsOf(credential);
      const account = await whoAmI(token);
      const next = { token, userId: account.id, person: account.person, name: claims.given_name || claims.name };
      sessionStorage.setItem('session', JSON.stringify(next));
      setSession(next);
    } catch (error) {
      fail(error);
    } finally {
      setNonce(newNonce()); // a nonce is good for one sign-in
      setBusy(false);
    }
  }

  function signOut() {
    sessionStorage.removeItem('session');
    setSession(null);
    setSelected([]);
  }

  function toggle(seat) {
    if (taken.has(seat.key)) return;
    setSelected((now) => (now.some((s) => s.key === seat.key) ? now.filter((s) => s.key !== seat.key) : [...now, seat]));
  }

  async function onReserve() {
    setBusy(true);
    setMessage(null);
    try {
      remember(await reserve(session.token, event, session.person, selected));
      setMessage({ kind: 'ok', text: `Reserved: ${selected.map((s) => s.label).join(', ')}.` });
      setSelected([]);
    } catch (error) {
      if (error.code === 'SEAT_TAKEN') {
        setMessage({ kind: 'error', text: 'Someone just took one of those seats. The map is up to date: pick another.' });
        setSelected([]);
      } else if (error.code === 'EVENT_FULL') {
        setMessage({ kind: 'error', text: error.message });
      } else {
        fail(error);
      }
    } finally {
      setBusy(false);
      refresh();
    }
  }

  async function onCancel(reservation) {
    setBusy(true);
    try {
      remember(await cancel(session.token, reservation.id));
      setMessage({ kind: 'ok', text: 'Cancelled: the seats are free again.' });
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  if (!config.account || !config.event || !config.publicKey) {
    return <main><h1>Almost there</h1><p>Run <code>npm run setup</code> first: see the README.</p></main>;
  }
  if (!event) {
    return <main><p>Loading the concert…</p></main>;
  }

  const name = event.name?.[0]?.at_value || 'The concert';
  const when = new Date(event.startDate).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'short' });
  return (
    <main>
      <header>
        <h1>{name}</h1>
        <p>{when}</p>
        {event.remainingAttendeeCapacity !== undefined && (
          <p className="left">{event.remainingAttendeeCapacity} of {event.maximumAttendeeCapacity} places left</p>
        )}
      </header>

      <section aria-label="Seats">
        <div className="stage">Stage</div>
        {ROWS.map((row) => (
          <div className="row" key={row}>
            <span className="row-name">{row}</span>
            {Array.from({ length: SEATS_PER_ROW }, (_, i) => {
              const number = String(i + 1);
              const seat = { key: seatKey(SECTION, row, number), section: SECTION, row, number, label: `${row}${number}` };
              const state = taken.get(seat.key) || (selected.some((s) => s.key === seat.key) ? 'selected' : 'free');
              return (
                <button key={seat.key} className={`seat ${state}`} disabled={!session || state === 'taken' || state === 'mine' || busy}
                  onClick={() => toggle(seat)} title={`Row ${row}, seat ${number}: ${state}`}>{number}</button>
              );
            })}
          </div>
        ))}
        <p className="legend">
          <span className="seat free" /> free <span className="seat selected" /> your pick
          <span className="seat mine" /> yours <span className="seat taken" /> taken
        </p>
      </section>

      {message && <p className={`message ${message.kind}`} role="status">{message.text}</p>}

      <section aria-label="Your tickets">
        {!session ? (
          <>
            <p>Sign in to reserve seats.</p>
            <GoogleLogin onSuccess={onGoogle} onError={() => setMessage({ kind: 'error', text: 'Google sign-in failed.' })} nonce={nonce} />
          </>
        ) : (
          <>
            <p>Signed in{session.name ? ` as ${session.name}` : ''}. <button className="link" onClick={signOut}>Sign out</button></p>
            <button disabled={!selected.length || busy} onClick={onReserve}>
              Reserve {selected.length || ''} seat{selected.length === 1 ? '' : 's'}
            </button>
            <h2>My tickets</h2>
            {mine.length === 0 ? <p>None yet.</p> : (
              <ul>
                {mine.map((r) => (
                  <li key={r.id}>
                    {seatsOf(r).map((key) => key.split('-').slice(1).join('')).join(', ')}
                    {' '}<button className="link" disabled={busy} onClick={() => onCancel(r)}>Cancel</button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>

      <footer>A demo of <a href="https://objectsgrid.com/">ObjectsGrid</a>: no backend code, seats that can't be sold twice.</footer>
    </main>
  );
}

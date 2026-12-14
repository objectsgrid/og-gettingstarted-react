// Everything the app asks ObjectsGrid, in one place. Visitors read with the public API key; signed-in people with the
// access token their Google sign-in was exchanged for. ObjectsGrid's access policy decides what each may do.

export const config = {
  api: import.meta.env.VITE_OBJECTSGRID_API || 'https://apis.objectsgrid.com',
  account: import.meta.env.VITE_OBJECTSGRID_ACCOUNT,
  publicKey: import.meta.env.VITE_OBJECTSGRID_PUBLIC_KEY,
  event: import.meta.env.VITE_OBJECTSGRID_EVENT,
  googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID,
};

const CONFIRMED = 'https://schema.org/ReservationConfirmed';
export const CANCELLED = 'https://schema.org/ReservationCancelled';

// Renew the access token this long before it ends, so a request never goes out with one about to expire.
const RENEW_BEFORE_MS = 60_000;

// ApiError carries ObjectsGrid's error: its code (such as SEAT_TAKEN, or invalid_grant from the token endpoint) and
// the message to show.
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.detail || body?.error_description || `ObjectsGrid answered ${status}`);
    this.status = status;
    this.code = body?.code || body?.error;
  }
}

// send makes one request, with bearer as its credential; a token request (form) carries its own.
async function send(path, { bearer, method = 'GET', body, form } = {}) {
  const headers = {};
  let payload;
  if (form) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(form);
  } else {
    headers.Authorization = `Bearer ${bearer}`;
    if (body) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
  }
  const response = await fetch(config.api + path, { method, headers, body: payload });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(response.status, json);
  }
  return json;
}

// The signed-in person's tokens, {accessToken, refreshToken, expiresAt}, or null. The access token lasts an hour; the
// refresh token gets a new pair, and works once: the answer carries the next one. The page keeps them through
// onTokens, and hears null when the sign-in has ended.
let tokens = null;
let onTokens = () => {};
let refreshing = null;

export function keepTokens(next, listener) {
  tokens = next;
  onTokens = listener;
}

const tokensFrom = (answer) => ({
  accessToken: answer.access_token,
  refreshToken: answer.refresh_token,
  expiresAt: Date.now() + answer.expires_in * 1000,
});

// renew trades the refresh token for new tokens (grant_type refresh_token). Requests that need it at the same time
// wait for the one renewal: a refresh token used twice is refused. A refused one (invalid_grant: it expired, was
// revoked, or the sign-in is older than the account's refreshTokenLifetimeHours) ends the sign-in.
function renew() {
  refreshing ??= send('/oauth2/token', { method: 'POST', form: { grant_type: 'refresh_token', refresh_token: tokens.refreshToken } })
    .then((answer) => {
      tokens = tokensFrom(answer);
      onTokens(tokens);
    })
    .catch((error) => {
      tokens = null;
      onTokens(null);
      error.signInEnded = true;
      throw error;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

// call sends a request as the signed-in person when there is one, else with the public API key. Their access token is
// renewed a minute before it ends, and once more if ObjectsGrid answers UNAUTHENTICATED anyway.
async function call(path, options = {}) {
  if (!tokens) {
    return send(path, { ...options, bearer: config.publicKey });
  }
  if (Date.now() > tokens.expiresAt - RENEW_BEFORE_MS) {
    await renew();
  }
  try {
    return await send(path, { ...options, bearer: tokens.accessToken });
  } catch (error) {
    if (error.code !== 'UNAUTHENTICATED' || !tokens) {
      throw error;
    }
    await renew();
    return send(path, { ...options, bearer: tokens.accessToken });
  }
}

// The concert: its name, date, place and capacity, with remainingAttendeeCapacity kept by ObjectsGrid.
export const getEvent = () => call(`/events/${config.event}`);

// The concert's Reservations that aren't cancelled. The policy shows everyone which seats they hold, and only their
// own holder who holds them (underName is hidden from everyone else). Lists follow writes by a second or two.
export async function listReservations(eventAtId) {
  const where = encodeURIComponent(JSON.stringify({
    reservationFor: { at_id: { equals: eventAtId } },
    reservationStatus: { notIn: [CANCELLED] },
  }));
  const page = await call(`/reservations?where=${where}&first=100`);
  return page.items;
}

// Google's ID token becomes ObjectsGrid access and refresh tokens (RFC 8693 token exchange). The User Account is
// created on the first sign-in; client_id is the Organization Account.
export async function signIn(idToken, nonce) {
  const answer = await send('/oauth2/token', {
    method: 'POST',
    form: {
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: idToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      client_id: config.account,
      nonce,
    },
  });
  return tokensFrom(answer);
}

// The signed-in person's User Account: its id is the access token's subject, and the account names its Person, whom
// their Reservations are for. The policy lets a person read their own User Account, not list them.
export async function whoAmI() {
  const payload = tokens.accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const { sub } = JSON.parse(atob(payload));
  return call(`/useraccounts/${encodeURIComponent(sub)}`);
}

// Reserve seats: one Ticket per seat. ObjectsGrid refuses a seat another Reservation holds (409 SEAT_TAKEN) and a
// Reservation past the Event's capacity (409 EVENT_FULL), also when two people click at the same moment.
export const reserve = (event, person, seats) => call('/reservations', {
  method: 'POST',
  body: {
    additionalType: 'EventReservation',
    reservationFor: { at_id: event.at_id },
    underName: { at_id: person },
    reservationStatus: CONFIRMED,
    reservedTicket: seats.map((seat) => ({ ticketedSeat: { seatSection: seat.section, seatRow: seat.row, seatNumber: seat.number } })),
  },
});

// Cancel a Reservation: its seats are free again at once.
export const cancel = (id) => call(`/reservations/${id}`, { method: 'PATCH', body: { reservationStatus: CANCELLED } });

// seatKey names a seat the same way for the map and for a Ticket.
export const seatKey = (section, row, number) => `${section}-${row}-${number}`;

export function seatsOf(reservation) {
  return (reservation.reservedTicket || [])
    .map((ticket) => ticket.ticketedSeat)
    .filter(Boolean)
    .map((seat) => seatKey(seat.seatSection, seat.seatRow, seat.seatNumber));
}

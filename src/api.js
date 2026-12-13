// Everything the app asks ObjectsGrid, in one place. Visitors read with the public API key; signed-in people with the
// access token their Google sign-in was exchanged for. ObjectsGrid's access policy decides what each may do.

export const config = {
  api: import.meta.env.VITE_OBJECTSGRID_API || 'https://apis.objectsgrid.com',
  accessPoint: import.meta.env.VITE_OBJECTSGRID_ACCESS_POINT || 'EU',
  account: import.meta.env.VITE_OBJECTSGRID_ACCOUNT,
  publicKey: import.meta.env.VITE_OBJECTSGRID_PUBLIC_KEY,
  event: import.meta.env.VITE_OBJECTSGRID_EVENT,
  googleClientId: import.meta.env.VITE_GOOGLE_CLIENT_ID,
};

const CONFIRMED = 'https://schema.org/ReservationConfirmed';
const CANCELLED = 'https://schema.org/ReservationCancelled';

// ApiError carries ObjectsGrid's error: its code (such as SEAT_TAKEN) and the message to show.
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.detail || body?.error_description || `ObjectsGrid answered ${status}`);
    this.status = status;
    this.code = body?.code || body?.error;
  }
}

async function call(path, { token, method = 'GET', body, form } = {}) {
  const headers = { 'X-ObjectsGrid-AccessPoint': config.accessPoint, Authorization: `Bearer ${token || config.publicKey}` };
  let payload;
  if (form) {
    delete headers.Authorization; // a token request carries its own credentials
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    payload = new URLSearchParams(form);
  } else if (body) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const response = await fetch(config.api + path, { method, headers, body: payload });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(response.status, json);
  }
  return json;
}

// The concert: its name, date, place and capacity, with remainingAttendeeCapacity kept by ObjectsGrid.
export const getEvent = (token) => call(`/events/${config.event}`, { token });

// The concert's Reservations that aren't cancelled. The policy shows everyone which seats they hold, and only their
// own holder who holds them (underName is hidden from everyone else). Lists follow writes by a second or two.
export async function listReservations(eventAtId, token) {
  const where = encodeURIComponent(JSON.stringify({
    reservationFor: { at_id: { equals: eventAtId } },
    reservationStatus: { notIn: [CANCELLED] },
  }));
  const page = await call(`/reservations?where=${where}&first=100`, { token });
  return page.items;
}

// Google's ID token becomes an ObjectsGrid access token (RFC 8693 token exchange). The User Account is created on the
// first sign-in; client_id is the Organization Account.
export async function signIn(idToken, nonce) {
  const answer = await call('/oauth2/token', {
    method: 'POST',
    form: {
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: idToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
      client_id: config.account,
      nonce,
    },
  });
  return answer.access_token;
}

// The signed-in person's User Account, found by the issuer and subject of their Google ID token: its id, to tell their
// Reservations, and its Person, whom their Reservations are for.
export async function whoAmI(token, iss, sub) {
  const answer = await call('/graphql', {
    token,
    method: 'POST',
    body: {
      query: 'query($iss: String!, $sub: String!) { userAccountByIssAndSub(iss: $iss, sub: $sub) { id person } }',
      variables: { iss, sub },
    },
  });
  if (answer.errors?.length) {
    throw new ApiError(400, { detail: answer.errors[0].message });
  }
  return answer.data.userAccountByIssAndSub;
}

// Reserve seats: one Ticket per seat. ObjectsGrid refuses a seat another Reservation holds (409 SEAT_TAKEN) and a
// Reservation past the Event's capacity (409 EVENT_FULL), also when two people click at the same moment.
export const reserve = (token, event, person, seats) => call('/reservations', {
  token,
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
export const cancel = (token, id) => call(`/reservations/${id}`, { token, method: 'PATCH', body: { reservationStatus: CANCELLED } });

// seatKey names a seat the same way for the map and for a Ticket.
export const seatKey = (section, row, number) => `${section}-${row}-${number}`;

export function seatsOf(reservation) {
  return (reservation.reservedTicket || [])
    .map((ticket) => ticket.ticketedSeat)
    .filter(Boolean)
    .map((seat) => seatKey(seat.seatSection, seat.seatRow, seat.seatNumber));
}

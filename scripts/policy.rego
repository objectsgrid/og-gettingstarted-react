# The tickets app's rules, added to the account's ABAC policy by setup.mjs.

# Everyone, visitors included, sees the concert, its hall and which seats are taken.
allow if {
	input.action in {"retrieve", "list"}
	input.objectType in {"Event", "Place", "Reservation"}
}

# Who holds a seat is shown only to them.
own_reservation if input.object.meta.createdBy == input.subject.id

redact contains field if {
	input.objectType == "Reservation"
	input.object != null # a new Reservation's own fields are its creator's to set
	not own_reservation
	some field in {"underName", "reservedTicket.ticketToken", "reservedTicket.ticketNumber"}
}

# People who signed in reserve seats, and change or cancel their own Reservations.
allow if {
	input.action == "create"
	input.objectType == "Reservation"
	input.subject.objectType == "UserAccount"
}

allow if {
	input.action in {"update", "patch", "delete"}
	input.objectType == "Reservation"
	input.subject.objectType == "UserAccount"
	input.object == null
}

allow if {
	input.action in {"update", "patch", "delete"}
	input.objectType == "Reservation"
	own_reservation
}

# A person reads their own User Account, to find their Person.
allow if {
	input.action == "retrieve"
	input.objectType == "UserAccount"
	input.object == null
}

allow if {
	input.action == "retrieve"
	input.objectType == "UserAccount"
	input.object.id == input.subject.id
}

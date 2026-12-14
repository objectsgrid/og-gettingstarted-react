# The tickets app's rules, added to the account's ABAC policy by setup.mjs.

# Everyone, visitors included, sees the concert, its hall and which seats are taken.
allow if {
	input.action in {"retrieve", "list"}
	input.objectType in {"Event", "Place", "Reservation"}
}

# Who holds a seat is shown only to them. Each hidden field is named in its own rule: ObjectsGrid then knows which
# fields are hidden, and lets everyone filter on the others, such as reservationFor.
own_reservation if input.object.meta.createdBy == input.subject.id

# A stored Reservation someone else made. A new one has no meta yet: its fields are its creator's to set.
someone_elses_reservation if {
	input.objectType == "Reservation"
	input.object.meta.createdBy != input.subject.id
}

redact contains "underName" if someone_elses_reservation

redact contains "reservedTicket.ticketToken" if someone_elses_reservation

redact contains "reservedTicket.ticketNumber" if someone_elses_reservation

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

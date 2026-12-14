# Customer account

Written for attestqa's own tests. The behaviour is taken from the Toolshop tests that passed against
the local application in November 2026 and from the application's published API document as read on
14 Dec 2026. This is not a document of the Toolshop project.

## Registering

A visitor registers with a first name, a last name, a date of birth, a street, a postal code, a
city, a state, a country, a phone number, an email address and a password. When the form is
accepted the account is created and the visitor is taken to the sign-in page. The visitor is not
signed in by registering.

### Age limit

Only adults may register. On the day of registration the customer must be at least 18 years old
and younger than 75. A customer aged 18 to 74 can register; a date of birth that makes the
customer 17, or 75, is refused.

### Password rules

A password has at least 8 characters, and holds an uppercase letter, a lowercase letter, a number
and a symbol. A password of 7 characters is refused even when it holds all four kinds.

### Required fields

When a required field is empty, no account is created and a message is shown at that field. For
the first name it is:

> First name is required

### An email address that is already registered

Each email address belongs to one account. A registration with an email address that already has
an account is refused, and the API answers it with status 409.

## Signing in

A customer signs in on the page `auth/login`, reached from "Sign in" in the header, with the
email address and the password. A customer who is signed in sees the page "My Account".

### A wrong email or password

A wrong email and a wrong password give the same message, so that it does not say whether the
email has an account:

> Invalid email or password.

The customer stays on the sign-in page.

### A locked account

After too many failed attempts the account is locked, and the API answers a sign-in with status 423. An account that an administrator has disabled is answered with status 403.

## Signing out

A signed-in customer signs out from the customer menu in the header. After that the header offers
"Sign in" again.

## Favourites

A signed-in customer adds a product to the favourites from the product's page and sees it in the
favourites list. A product is in the list once: adding it a second time does not add a second
entry. Removing it takes it off the list.

A visitor who is not signed in and opens the favourites page is sent to the sign-in page.

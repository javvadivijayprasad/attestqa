# Cart and checkout

Written for attestqa's own tests. The behaviour is taken from the Toolshop tests that passed against
the local application in November 2026 and from the application's published API document as read on
14 Dec 2026. This is not a document of the Toolshop project.

## Adding to the cart

Choosing "Add to cart" on a product's page puts the product in the cart, shows the number of
items at the cart icon in the header, and shows this confirmation:

> Product added to shopping cart.

A visitor does not need to be signed in to fill a cart.

## Changing the cart

On the cart page each product is one line with its quantity and its line total. Changing the
quantity of a line changes the line total and the cart total. Removing a line takes the product
out of the cart and changes the cart total.

## Checking out

Only a signed-in customer can check out. A visitor who is not signed in and opens the checkout
directly is sent to the sign-in page.

To buy what is in the cart:

1. Open the cart page.
2. Check each line and its quantity, and the cart total.
3. Choose "Proceed to checkout".
4. Sign in, if you are not signed in. A customer who is already signed in is not asked again.
5. On the "Billing" step, check the billing address. The first name, the last name and the address are filled in from the customer's profile.
6. On the payment step, choose a payment method.
7. Choose "Confirm".

When the payment is accepted the page shows:

> Payment was successful

## Payment methods

There are five: bank transfer, cash on delivery, credit card, buy now pay later, and gift card.
"Cash on Delivery" asks for no further details. Each of the other four asks for its own details.

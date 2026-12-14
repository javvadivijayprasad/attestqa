# Catalogue

Written for attestqa's own tests. The behaviour is taken from the Toolshop tests that passed against
the local application in November 2026 and from the application's published API document as read on
14 Dec 2026. This is not a document of the Toolshop project.

## The product list

The home page lists the products, each with its name, its price and its picture. The list is
shown in pages. Choosing another page shows a different set of products, and the control for the
page being shown is marked as the current one.

## Filters

Ticking a category shows only the products of that category. Ticking a brand shows only the
products of that brand. Unticking the filter shows the whole list again. A filter stays in force
when the customer goes to another page of the list.

## Search

Searching for a word shows only the products whose names hold that word. Clearing the search
shows the whole list again. Searching for a word that no product name holds shows no products and
this message:

> There are no products found.

## Sorting

The sort control has these choices:

- "Name (A - Z)"
- "Price (Low - High)", from the cheapest to the most expensive
- "Price (High - Low)", from the most expensive to the cheapest

A sort is applied to the products the filters have left, not to the whole catalogue.

## A product's page

Opening a product from the list shows its name, its price, its description and the button
"Add to cart". Under it are the related products; choosing one opens that product's own page.

### Quantity

The quantity on a product's page starts at 1. The plus button raises it by one. The minus button
does not take it below 1.

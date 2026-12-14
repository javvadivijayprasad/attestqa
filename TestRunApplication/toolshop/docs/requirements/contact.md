# Contact form

Written for attestqa's own tests. The behaviour is taken from the Toolshop tests that passed against
the local application in November 2026 and from the application's published API document as read on
14 Dec 2026. This is not a document of the Toolshop project.

A customer sends the shop a message with a first name, a last name, an email address, a subject
chosen from a list, and a message.

## Required fields

Each of these fields is required. When one is empty the form is not sent and a message is shown
at that field.

| Field left empty | Message shown |
| --- | --- |
| First name | First name is required |
| Last name | Last name is required |
| Email address | Email is required |
| Message | Message is required |

## Email format

An email address without an @ is refused with this message:

> Email format is invalid

## Length of the message

A message holds at most 250 characters. The subject holds at most 120.

## After sending

A form that is sent shows this message:

> Thanks for your message!

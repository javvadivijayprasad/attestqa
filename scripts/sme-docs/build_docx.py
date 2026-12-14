"""Writes TestRunApplication/toolshop/docs/guides/registering-a-customer.docx."""
from pathlib import Path
from docx import Document

OUT = Path(__file__).resolve().parents[2] / "TestRunApplication/toolshop/docs/guides/registering-a-customer.docx"

doc = Document()
doc.core_properties.author = "attestqa tests"
doc.core_properties.title = "Registering a customer"
doc.add_heading("Registering a customer", level=1)
doc.add_paragraph(
    "Written for attestqa's own tests. The behaviour is taken from the Toolshop tests that passed "
    "against the local application in November 2026 and from the application's published API "
    "document as read on 14 Dec 2026. This is not a document of the Toolshop project."
)
doc.add_heading("Who this is for", level=2)
doc.add_paragraph(
    "The service desk, when a customer asks how to open an account, and a tester who needs a new "
    "account for a test."
)
doc.add_heading("Steps", level=2)
for step in [
    "Open the registration page.",
    "Enter the first name and the last name.",
    "Enter the date of birth. The customer must be at least 18 years old and younger than 75.",
    "Enter the street, the postal code, the city, the state and the country.",
    "Enter the phone number.",
    "Enter the email address. It must not belong to an account already.",
    "Enter a password of at least 8 characters that holds an uppercase letter, a lowercase letter, a number and a symbol.",
    'Choose "Register".',
    "The sign-in page opens. Sign in with the new email address and password.",
]:
    doc.add_paragraph(step, style="List Number")
doc.add_heading("When the form is refused", level=2)
doc.add_paragraph(
    "No account is created. A message is shown at each field that is wrong. An empty first name "
    'gives "First name is required".'
)
doc.add_heading("The fields", level=2)
table = doc.add_table(rows=1, cols=3)
table.style = "Table Grid"
for cell, text in zip(table.rows[0].cells, ["Field", "Longest value", "Rule"]):
    cell.text = text
for row in [
    ("First name", "40 characters", "Required"),
    ("Last name", "20 characters", "Required"),
    ("Date of birth", "", "Age 18 to 74 on the day of registration"),
    ("Street", "70 characters", ""),
    ("Postal code", "10 characters", ""),
    ("City", "40 characters", ""),
    ("State", "40 characters", ""),
    ("Country", "40 characters", ""),
    ("Phone", "24 characters", ""),
    ("Email address", "256 characters", "Required; one account for each address"),
    ("Password", "", "Required; at least 8 characters, with all four kinds"),
]:
    for cell, text in zip(table.add_row().cells, row):
        cell.text = text
OUT.parent.mkdir(parents=True, exist_ok=True)
doc.save(OUT)
print("wrote", OUT)

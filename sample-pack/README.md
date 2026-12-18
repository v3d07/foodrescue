# FoodRescue sample pack

Fake but realistic data for FoodRescue. Your product can run on it from the first minute. Every person, business and label in it is made up.

## The domain

FoodRescue runs in one city. Restaurants, a bakery, a shop, a deli and a university canteen post food they would otherwise throw away. They post it before closing. Neighbours, students and shelters collect it in the pickup window the donor sets.

Every post comes with a photo of the food's label. Each donor writes or prints labels its own way. Some are handwritten.

### Who uses it

- **Donor staff:** post surplus at the end of service and set the pickup window.
- **Collectors:** neighbours, students and shelters. Some of them avoid certain allergens.
- **Shelter coordinators:** plan a van run around what's posted tonight.

### The rules that matter

- Food can be handed over until the use-by date on its label.
- A pickup window ends before the donor closes.
- A collector must never be offered food with an allergen they avoid.
- Allergens come from the label. Labels use the 14 major allergen groups, written in plain words.
- Now, in this pack, is 19:30 on Friday 18 December 2026.

## A typical evening

It's 19:30. Ines runs the evening shift at Northside Night Shelter. She has a van until 21:00 and 30 beds to feed. Two residents have a peanut allergy.

She opens FoodRescue to see what she can collect tonight. For each post she needs to know three things: is it still good, can her residents eat it, and when does she have to be there. When the product says a post is fine for her residents, she wants to see which label line says so.

Across town, Rui closes the kitchen at Little Lisbon. He photographs the labels on tonight's leftovers, posts them, and wants them gone before he locks up.

## Files

| File | What it holds |
|---|---|
| `donors.csv` | One row per donor: who they are and when they close |
| `collectors.csv` | One row per collector, with the allergens they avoid |
| `posts.csv` | One row per post of surplus food, linked to a donor and a label photo |
| `labels/` | The label photos, one PNG per row in `posts.csv` |

Every column is described in `FIELDS.md`.

The label photos are the only record of what a label says. No file repeats them as text. Reading them is part of the job.

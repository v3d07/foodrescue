# Field dictionary

All files are UTF-8 CSV with a header row. Times are local, `HH:MM` on 18 Dec 2026 unless a full date is given.

## donors.csv

| Column | Type | Meaning |
|---|---|---|
| `donor_id` | text | Unique ID, for example `D-01` |
| `name` | text | The business name |
| `type` | text | `bakery`, `restaurant`, `shop`, `deli` or `canteen` |
| `area` | text | The part of the city it's in |
| `closes_at` | time | When it closes tonight |

## collectors.csv

| Column | Type | Meaning |
|---|---|---|
| `collector_id` | text | Unique ID, for example `K-01` |
| `name` | text | A person, a student group or a shelter |
| `type` | text | `neighbour`, `student`, `student group` or `shelter` |
| `avoids` | text | Allergens this collector must never get, separated by `; `, or `none` |

## posts.csv

| Column | Type | Meaning |
|---|---|---|
| `post_id` | text | Unique ID, for example `P-301` |
| `donor_id` | text | Who posted it |
| `item_name` | text | What the donor typed as the name |
| `food_type` | text | Picked by the donor from a list: `cooked meal`, `ready-to-eat`, `baked goods`, `fresh produce`, `packaged` |
| `portions` | text | How many portions, as the donor typed it |
| `posted_at` | datetime | When it was posted, `YYYY-MM-DD HH:MM` |
| `pickup_from` | time | Start of the pickup window |
| `pickup_until` | time | End of the pickup window |
| `label_file` | text | Path to the label photo, relative to this folder |

## labels/*.png

Photos of the label on the food. A label shows the item, when it was prepared or packed, the use-by date and the allergens. Most also list the ingredients. Label styles differ from donor to donor.

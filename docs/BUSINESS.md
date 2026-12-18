# FoodRescue — One-Page Business Plan
**Burch SaaS Hackathon · Card 4: FoodRescue · Team VEUV** *(Vedad Muhić, Uroš Papaz, Vuk Đerić, Emin Grebić)*

> **Opening Scene:** *"A bakery has one tray left and twenty minutes before closing. Who can pick it up?"*

**Pitch Line (For the Paying Customer):**  
*For 300 KM/month, FoodRescue turns a Sarajevo company's CSR budget into a database-verified monthly ledger of local restaurant surplus handed safely to shelters and neighbours—without the sponsor ever touching food or logistics.*

---

## 1. Problem & Solution
Bakeries, restaurants, delis, and canteens discard edible food at closing while neighbours, students, and shelters nearby need meals—but coordinating last-minute pickups safely is hard when labels are messy and allergen mistakes are dangerous. **FoodRescue** lets kitchens post surplus in under a minute with a label photo; our offline OCR + deterministic rule engine flags allergens and use-by dates with verbatim evidence (and holds anything unclear for **"check by hand"** review), while collectors claim and confirm pickups in real time before closing.

---

## 2. Customers & Target Users
| Group | Role in FoodRescue | Price | Why They Use It |
| :--- | :--- | :--- | :--- |
| **Corporate CSR Sponsors** *(Paying Customer)* | Local Sarajevo banks, telcos, IT firms & regional employers | **300 KM / month** *(pilot hypothesis)* | Turns existing CSR/ESG budget into auditable local food-rescue proof with zero operational burden. |
| **Food Donors** *(Supply)* | Restaurants, bakeries, cafés, shops, delis, canteens | **Free** | Clears end-of-night surplus fast before lock-up with documented allergen & expiry checks. |
| **Collectors** *(Demand)* | Night shelters, students, student pantries, neighbours | **Free** | Finds allergen-filtered, use-by-verified food nearby within clear 24h pickup windows. |

*Why CSR sponsors pay (instead of donors or cities):* Keeping kitchens and shelters **100% free** removes onboarding friction on both sides of the marketplace and avoids slow municipal procurement cycles.

---

## 3. Pricing & What the Sponsor Buys *(Hypotheses to Validate)*
- **Proposed Pilot Price:** **300 KM / month**, invoiced monthly (testing **200 / 300 / 500 KM** tiers during discovery).
- **Pilot Scope:** Covers **up to 5 donor locations** in Sarajevo (e.g., Stari Grad, Centar, Grbavica, Novo Sarajevo).
- **Deliverables Included:**
  1. **Monthly Verified Handover Ledger:** Generated straight from real SQLite `collections` confirmation rows (donor, neighbourhood, item, quantity, timestamp)—zero estimated or fabricated stats.
  2. **Brand-Safe Compliance Trail:** Every post is backed by OCR label citations or an immutable Human Review audit trail (`check by hand`), plus automated **City Food Safety 2-Hour Handover Rule** enforcement and an inspector-ready **Spot-Check Compliance Log** (proving cooked/ready-to-eat food made on site was handed over within 120 minutes of preparation), protecting donor and sponsor reputation.
  3. **Local Community Attribution:** Sponsor recognition on the live rescue board without managing food, vans, or volunteers.

---

## 4. Validation Plan & 60-Day Pilot Decision Gate
- **Willingness-to-Pay Test:** Interview **8–10 Sarajevo CSR/HR/communications leads** (banks, telcos, IT companies) using this 1-page plan + live Verified Handover Ledger demo; test 200 / 300 / 500 KM tiers and request a **non-binding 60-day pilot Letter of Intent (LOI)**.
- **60-Day Scale-or-Pivot Gate:** Evaluate after 60 days across up to 5 kitchens using three real measured criteria: **(1)** weekly active donor posting rate, **(2)** % of posted trays confirmed collected before closing, and **(3)** sponsor written intent to renew on a paid monthly invoice.

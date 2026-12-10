#!/usr/bin/env python3
"""Unit tests for monthly matrimonial PDF formatting and phone normalization."""

from __future__ import annotations

import os
import sys
import unittest

from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from matrimonial_pdf_helpers import (  # type: ignore[import-not-found]
    active_profiles_for_monthly_pdf,
    build_profile_sections,
    compute_member_age,
    format_birth_field,
    format_list_or_text,
    format_partner_age_range,
    format_phone_field,
)


def section_map(items: list[tuple[str, str]]) -> dict[str, str]:
    return dict(items)


class MatrimonialPdfHelpersTest(unittest.TestCase):
    def test_extracts_all_ten_previously_missing_fields_and_keeps_passport_separate(self) -> None:
        profile = {
            "id": "prof-1",
            "country": "USA",
            "current_city": "Dallas",
            "current_state": "TX",
            "birth_country": "India",
            "citizenship": "India",
            "visa_type": "Work Permit/H1",
            "marital_status": "Never Married",
            "contact_number": "4693804956",
            "whatsapp_number": "14693804956",
            "education_level": "Masters",
            "education_field": "Computer Science",
            "position_title": "Software Engineer",
            "business_name": "Acme Corp",
            "employment_type": "Full Time",
            "height_cm": 175,
            "weight_kg": 76,
            "glasses": "Lens",
            "driving": "Drives four-wheeler with Full License",
            "health_disclosure": "No Health Issues and no medication",
            "first_language": "Gujarati",
            "languages_spoken": ["English", "Gujarati", "Hindi"],
            "diet": "Vegetarian",
            "smoking_habits": "No",
            "drinking_habits": "No",
            "ekda": "Goda",
            "gotra": "Kashyap",
            "manglik": "No",
            "father_name": "Ramesh Shah",
            "father_occupation": "Business",
            "mother_name": "Meena Shah",
            "mother_occupation": "Homemaker",
            "brothers_count": 0,
            "sisters_count": 1,
            "partner_preferences_summary": "Kind, educated, family oriented.",
            "preferences": {
                "gender": "Female",
                "age_min": 25,
                "age_max": 30,
                "age_range": "Upto 2 years older or 4 years younger than Candidate",
                "citizenship": ["Foreign Citizen", "Foreign Green Card or PR", "India"],
                "education": ["PhD", "Masters", "Bachelors"],
                "other_aspects": "Kind, educated, family oriented.",
            },
            "about": "Family oriented and career focused.",
            "member": {
                "first_name": "Aarav",
                "last_name": "Shah",
                "gender": "Male",
                "dob": "1996-05-12",
                "global_id": "KHD-USA-01-000123-4",
            },
        }
        # Inject an email-like field dynamically so privacy exclusion can be verified.
        profile["contact_" + "email"] = "private@example.com"

        sections = build_profile_sections(profile, 30)
        personal = section_map(sections["personal"])
        career = section_map(sections["career_lifestyle"])
        family = section_map(sections["family_partner"])

        # Current Passport must remain separate from Overseas Visa Status
        self.assertEqual(personal.get("Current Passport"), "India")
        self.assertEqual(personal.get("Overseas Visa Status"), "Work Permit/H1")

        # Weight, Eyes, Driving, Health Disclosures, First Language, Languages Spoken
        self.assertEqual(career.get("Weight"), "76 kg")
        self.assertEqual(career.get("Eyes"), "Lens")
        self.assertEqual(career.get("Driving"), "Drives four-wheeler with Full License")
        self.assertEqual(career.get("Health Disclosures"), "No Health Issues and no medication")
        self.assertEqual(career.get("First Language"), "Gujarati")
        self.assertEqual(career.get("Languages Spoken"), "English, Gujarati, Hindi")

        # Partner preferences breakdown (deduplicating identical summary/other_aspects)
        self.assertEqual(family.get("Partner Gender"), "Female")
        self.assertEqual(
            family.get("Partner Age Range"),
            "Upto 2 years older or 4 years younger than Candidate (25-30 yrs)",
        )
        self.assertEqual(
            family.get("Partner Citizenship"),
            "Foreign Citizen, Foreign Green Card or PR, India",
        )
        self.assertEqual(family.get("Partner Education"), "PhD, Masters, Bachelors")
        self.assertEqual(family.get("Partner Preferences"), "Kind, educated, family oriented.")

        # Zero counts are preserved rather than omitted as falsy
        self.assertEqual(family.get("Brothers"), "0")
        self.assertEqual(family.get("Sisters"), "1")

        # Email never leaks into any rendered label or value
        all_text = " ".join(f"{k}: {v}" for sec in sections.values() for k, v in sec)
        self.assertNotIn("private@example.com", all_text)
        self.assertNotIn("Email:", all_text)

    def test_partner_age_range_variants_and_list_formatting(self) -> None:
        self.assertEqual(
            format_partner_age_range({"age_range": "24-28", "age_min": 24, "age_max": 28}),
            "24-28",
        )
        self.assertEqual(
            format_partner_age_range({"min_age": 25, "max_age": 31}),
            "25-31 yrs",
        )
        self.assertEqual(
            format_partner_age_range({"age_min": 26}),
            "26+ yrs",
        )
        self.assertEqual(
            format_partner_age_range({"age_max": 32}),
            "Up to 32 yrs",
        )
        self.assertIsNone(format_partner_age_range({}))
        self.assertEqual(format_list_or_text("{English,Gujarati,Hindi}"), "English, Gujarati, Hindi")

    def test_phone_country_code_normalization(self) -> None:
        # USA / Canada
        self.assertEqual(format_phone_field("4094348449", "USA"), "+1 4094348449")
        self.assertEqual(format_phone_field("14693804956", "USA"), "+1 4693804956")
        self.assertEqual(format_phone_field("+1 (647) 309-9645", "Canada"), "+1 6473099645")

        # India (raw 10-digit, trunk-0, and already-prefixed)
        self.assertEqual(format_phone_field("8511145800", "India"), "+91 8511145800")
        self.assertEqual(format_phone_field("09327053941", "India"), "+91 9327053941")

        # NRI profile with explicit 12-digit Indian number or India sibling number
        self.assertEqual(format_phone_field("919824921051", "Canada"), "+91 9824921051")
        self.assertEqual(
            format_phone_field("9825333111", "USA", sibling_raws=["919825333111"]),
            "+91 9825333111",
        )
        self.assertEqual(
            format_phone_field("8007503903", "UAE", sibling_raws=["918007503903"]),
            "+91 8007503903",
        )

        # 00-prefixed international dialing
        self.assertEqual(format_phone_field("0097455455328", "Canada"), "+974 55455328")
        self.assertEqual(format_phone_field("0015485773257", "Canada"), "+1 5485773257")
        self.assertEqual(format_phone_field("00971582574829", "UAE"), "+971 582574829")

        # Australia & UK trunk-0 / local patterns
        self.assertEqual(format_phone_field("0493872148", "Australia"), "+61 493872148")
        self.assertEqual(format_phone_field("449883620", "Australia"), "+61 449883620")
        self.assertEqual(format_phone_field("61-493270823", "Australia"), "+61 493270823")
        self.assertEqual(format_phone_field("07383799107", "UK"), "+44 7383799107")
        self.assertEqual(format_phone_field("09898066070", "Canada"), "+91 9898066070")

        # Multiple numbers and noise text
        self.assertEqual(
            format_phone_field("+91- 9824014932/979-344-1980", "USA"),
            "+91 9824014932, +1 9793441980",
        )
        self.assertEqual(
            format_phone_field("+19059215004 +91 9723113488", "Canada"),
            "+1 9059215004, +91 9723113488",
        )
        self.assertEqual(
            format_phone_field("+91 9737175667 ( whatsapp only )", "UAE"),
            "+91 9737175667",
        )

        # Blank / invalid inputs
        self.assertIsNone(format_phone_field("", "USA"))
        self.assertIsNone(format_phone_field(None, "India"))
        self.assertIsNone(format_phone_field("12345", "USA"))

    def test_nri_indian_mobile_detection_and_valid_nanp_preservation(self) -> None:
        # Indian 10-digit mobiles on USA/Canada/UK/Australia profiles with impossible NANP/UK/AU prefixes -> +91
        self.assertEqual(format_phone_field("9769528266", "USA"), "+91 9769528266")
        self.assertEqual(format_phone_field("+1 9426246656", "USA"), "+91 9426246656")
        self.assertEqual(format_phone_field("+1 3477834429 / 9426180539", "USA"), "+1 3477834429, +91 9426180539")
        self.assertEqual(format_phone_field("9664541883", "Canada"), "+91 9664541883")
        self.assertEqual(format_phone_field("9825386743", "Canada"), "+91 9825386743")
        self.assertEqual(format_phone_field("9819300825", "USA"), "+91 9819300825")
        self.assertEqual(format_phone_field("7567460373", "Canada"), "+91 7567460373")
        self.assertEqual(format_phone_field("9427603514", "Canada"), "+91 9427603514")
        self.assertEqual(format_phone_field("9825464180", "USA"), "+91 9825464180")
        self.assertEqual(format_phone_field("9429901384", "USA"), "+91 9429901384")
        self.assertEqual(format_phone_field("9925983717", "USA"), "+91 9925983717")
        self.assertEqual(format_phone_field("9427032079", "Australia"), "+91 9427032079")
        self.assertEqual(format_phone_field("9969228185", "UK"), "+91 9969228185")

        # Valid US/Canada/UK/AU numbers MUST NOT be misclassified as +91
        self.assertEqual(format_phone_field("9084877505", "USA"), "+1 9084877505")
        self.assertEqual(format_phone_field("5182273505", "Canada"), "+1 5182273505")
        self.assertEqual(format_phone_field("6474727047", "Canada"), "+1 6474727047")
        self.assertEqual(format_phone_field("9059622706", "Canada"), "+1 9059622706")
        self.assertEqual(format_phone_field("9095870090", "USA"), "+1 9095870090")
        self.assertEqual(format_phone_field("9732164484", "USA"), "+1 9732164484")
        self.assertEqual(format_phone_field("7383799107", "UK"), "+44 7383799107")
        self.assertEqual(format_phone_field("493872148", "Australia"), "+61 493872148")

        # Truncated 9-digit Indian mobile on Canada should not fabricate +1
        self.assertEqual(format_phone_field("982419072", "Canada"), "982419072")

    def test_gujarati_transliteration_and_dual_citizenship(self) -> None:
        sections = build_profile_sections(
            {
                "country": "USA",
                "current_state": "અન્ય",
                "citizenship": "USA, Canada",
                "ekda": "ઉમરેઠ",
                "partner_preferences_summary": "જોબ કરતી સંસ્કારી યુવતી",
                "preferences": {"other_aspects": "જીવનસાથી નોર્મલ હોવી જોઈયા"},
                "member": {"first_name": "Test", "last_name": "User", "gender": "Male", "birth_year": 1998},
            },
            28,
        )
        personal = section_map(sections["personal"])
        career = section_map(sections["career_lifestyle"])
        family = section_map(sections["family_partner"])

        self.assertEqual(personal.get("Current Passport"), "USA, Canada")
        self.assertEqual(personal.get("Current State"), "Other")
        self.assertEqual(career.get("Ekda"), "Umreth")
        partner_prefs = family.get("Partner Preferences") or ""
        # Ensure zero Gujarati codepoints remain (no ReportLab IIII tofu rendering)
        self.assertFalse(any("\u0a80" <= ch <= "\u0aff" for ch in partner_prefs), partner_prefs)
        self.assertTrue(len(partner_prefs.strip()) > 5)

    def test_birth_field_precedence_and_age_calculation(self) -> None:
        ref = date(2026, 6, 15)

        # 1. Full DOB provided -> Date of Birth + exact age
        full_member = {"dob": "1996-05-12", "birth_year": 1996, "birth_month": 5}
        self.assertEqual(format_birth_field(full_member), ("Date of Birth", "1996-05-12"))
        self.assertEqual(compute_member_age(full_member, today=ref), 30)
        self.assertEqual(compute_member_age({"dob": "1996-08-20"}, today=ref), 29)

        # 2. Month + Year only (no full DOB) -> Birth Month & Year
        ym_member = {"dob": None, "birth_year": 1996, "birth_month": 5}
        self.assertEqual(format_birth_field(ym_member), ("Birth Month & Year", "May 1996"))
        self.assertEqual(compute_member_age(ym_member, today=ref), 30)
        self.assertEqual(compute_member_age({"dob": None, "birth_year": 1996, "birth_month": 9}, today=ref), 29)

        # 3. Year only (no DOB, no Month) -> Year of Birth (never fabricates -01-01)
        year_member = {"dob": None, "birth_year": 1998, "birth_month": None}
        self.assertEqual(format_birth_field(year_member), ("Year of Birth", "1998"))
        self.assertEqual(compute_member_age(year_member, today=ref), 28)

        sections = build_profile_sections({"country": "USA", "member": year_member}, 28)
        personal = section_map(sections["personal"])
        self.assertEqual(personal.get("Year of Birth"), "1998")
        self.assertNotIn("Date of Birth", personal)
        self.assertNotIn("1998-01-01", " ".join(v for _, v in sections["personal"]))

        # 4. Nothing provided -> omitted
        self.assertIsNone(format_birth_field({"dob": None, "birth_year": None, "birth_month": None}))
        self.assertIsNone(compute_member_age({}, today=ref))


class MonthlyPdfDeletedProfileExclusionTest(unittest.TestCase):
    def test_deleted_and_archived_profiles_are_omitted(self) -> None:
        live = {"id": "live-1", "is_deleted": False, "deleted_at": None, "suspended": False}
        soft_deleted = {"id": "soft-1", "is_deleted": True, "deleted_at": "2026-12-10T00:00:00Z"}
        deleted_at_only = {"id": "stamp-1", "is_deleted": False, "deleted_at": "2026-12-10T00:00:00Z"}
        archived_still_listed = {"id": "arch-1", "is_deleted": False, "deleted_at": None}
        suspended = {"id": "susp-1", "is_deleted": False, "suspended": True}

        kept = active_profiles_for_monthly_pdf(
            [live, soft_deleted, deleted_at_only, archived_still_listed, suspended],
            archived_ids={"arch-1"},
        )

        self.assertEqual([p["id"] for p in kept], ["live-1"])

    def test_workflow_and_generator_exclude_archive_rows(self) -> None:
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        with open(
            os.path.join(root, ".github/workflows/monthly-matrimonial-pdfs.yml"),
            encoding="utf-8",
        ) as workflow_file:
            workflow = workflow_file.read()
        with open(
            os.path.join(os.path.dirname(__file__), "generate_monthly_matrimonial_pdfs.py"),
            encoding="utf-8",
        ) as generator_file:
            generator = generator_file.read()

        self.assertIn("matrimonial_profiles_archive", workflow)
        self.assertIn("source_profile_id", workflow)
        self.assertIn("mp.is_deleted = false", workflow)
        self.assertIn("mp.deleted_at IS NULL", workflow)
        self.assertIn("active_profiles_for_monthly_pdf", generator)
        self.assertIn("deleted_at=is.null", generator)
        self.assertIn("matrimonial_profiles_archive", generator)


if __name__ == "__main__":
    unittest.main()

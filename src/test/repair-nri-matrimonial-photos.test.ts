import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseCsv,
  fixEmailTypo,
  isDirectImageUrl,
  hasValidImageMagicBytes,
  extensionForMimeType,
  buildKeyedPhotoRepairCandidates,
  buildDbLookupIndex,
  matchSheetRowToDbRecord,
  decidePhotoRepairAction,
  buildPublicAvatarUrl,
  buildUpdatedPhotosArray,
} from "../../scripts/lib/nri-photo-repair-utils.mjs";

const PROJECT_ROOT = join(__dirname, "../..");

describe("nri-photo-repair-utils", () => {
  it("parses CSV with quoted commas, escaped quotes, and CRLF", () => {
    const csv =
      'Member-ID,First Name,Last Name,Notes,Photo URL\r\n' +
      'M-01-NEE-001,Neev,Shah,"Los Angeles, ""CA""",https://i.imgur.com/TBwm434.jpeg\r\n' +
      'M-99-HET-001,Het,Shah,"New York, NY",https://i.imgur.com/jGusSYP.jpeg\r\n';
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]._row).toBe(2);
    expect(rows[0]["Notes"]).toBe('Los Angeles, "CA"');
    expect(rows[0]["Photo URL"]).toBe("https://i.imgur.com/TBwm434.jpeg");
    expect(rows[1]._row).toBe(3);
    expect(rows[1]["First Name"]).toBe("Het");
  });

  it("normalizes common email typos", () => {
    expect(fixEmailTypo("User@Gmil.com")).toBe("user@gmail.com");
    expect(fixEmailTypo("Test@gmail.con")).toBe("test@gmail.com");
    expect(fixEmailTypo("bad-email")).toBe("");
  });

  it("validates direct image URLs and rejects album/gallery/empty URLs", () => {
    expect(isDirectImageUrl("https://i.imgur.com/TBwm434.jpeg")).toBe(true);
    expect(isDirectImageUrl("https://i.imgur.com/djr8gc3.png")).toBe(true);
    expect(isDirectImageUrl("https://example.com/photo.webp?v=1")).toBe(true);
    expect(isDirectImageUrl("")).toBe(false);
    expect(isDirectImageUrl("https://imgur.com/a/g5FDub2")).toBe(false);
    expect(isDirectImageUrl("https://imgur.com/gallery/abc123")).toBe(false);
    expect(isDirectImageUrl("not-a-url")).toBe(false);
  });

  it("validates image magic bytes and rejects HTML disguised as image", () => {
    expect(hasValidImageMagicBytes(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00]), "image/jpeg")).toBe(true);
    expect(
      hasValidImageMagicBytes(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png"),
    ).toBe(true);
    expect(
      hasValidImageMagicBytes(
        Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
        "image/webp",
      ),
    ).toBe(true);
    expect(hasValidImageMagicBytes(new TextEncoder().encode("GIF89a..."), "image/gif")).toBe(true);
    expect(hasValidImageMagicBytes(new TextEncoder().encode("<html><body>hi</body></html>"), "image/jpeg")).toBe(false);
    expect(hasValidImageMagicBytes(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]), "text/html")).toBe(false);
  });

  it("maps mime types to extensions", () => {
    expect(extensionForMimeType("image/jpeg")).toBe("jpg");
    expect(extensionForMimeType("image/png; charset=utf-8")).toBe("png");
    expect(extensionForMimeType("image/webp")).toBe("webp");
    expect(extensionForMimeType("text/html")).toBeNull();
  });

  it("skips missing, non-direct, and duplicate Photo URL rows without shifting linkage across rows", () => {
    const sheetRows = [
      {
        _row: 65,
        "Member-ID": "M-01-NEE-001",
        "First Name": "Neev",
        "Last Name": "Shah",
        "Email Address": "umeshshahnad@gmail.com",
        "Candidate or Parent Email": "neevshah1273@gmail.com",
        "Year Born": "2001",
        "Present City": "Los Angeles",
        "Gender": "Male",
        "Photo URL": "https://i.imgur.com/TBwm434.jpeg",
        "The IMGUR URL": "https://i.imgur.com/jGusSYP.jpeg",
      },
      {
        _row: 66,
        "Member-ID": "M-01-MIS-001",
        "First Name": "Missing",
        "Last Name": "Photo",
        "Email Address": "missing@example.com",
        "Photo URL": "",
        "The IMGUR URL": "https://i.imgur.com/SHOULD_NEVER_BE_USED.jpeg",
      },
      {
        _row: 84,
        "Member-ID": "M-99-HET-001",
        "First Name": "Het",
        "Last Name": "Shah",
        "Email Address": "belautpal@gmail.com",
        "Candidate or Parent Email": "belautpal@gmail.com",
        "Year Born": "1999",
        "Present City": "New york USA",
        "Gender": "Male",
        "Photo URL": "https://i.imgur.com/jGusSYP.jpeg",
        "The IMGUR URL": "https://i.imgur.com/Z1PHs0n.jpeg",
      },
      {
        _row: 100,
        "Member-ID": "M-00-OK-001",
        "First Name": "Ok",
        "Last Name": "Member",
        "Email Address": "ok@example.com",
        "Photo URL": "https://i.imgur.com/SAME123.jpeg",
        "The IMGUR URL": "https://i.imgur.com/SAME123.jpeg",
      },
      {
        _row: 166,
        "Member-ID": "F-00-DHR-001",
        "First Name": "Dhruvi",
        "Last Name": "Shah",
        "Email Address": "dhruvi@example.com",
        "Photo URL": "https://imgur.com/a/g5FDub2",
        "The IMGUR URL": "https://i.imgur.com/Ne2csYx.jpeg",
      },
      {
        _row: 167,
        "Member-ID": "M-00-DUP-001",
        "First Name": "Dup",
        "Last Name": "One",
        "Email Address": "dup1@example.com",
        "Photo URL": "https://i.imgur.com/DUP999.jpeg",
        "The IMGUR URL": "https://i.imgur.com/ALT1.jpeg",
      },
      {
        _row: 168,
        "Member-ID": "M-00-DUP-002",
        "First Name": "Dup",
        "Last Name": "Two",
        "Email Address": "dup2@example.com",
        "Photo URL": "https://i.imgur.com/DUP999.jpeg",
        "The IMGUR URL": "https://i.imgur.com/ALT2.jpeg",
      },
    ];

    const { candidates, skipped } = buildKeyedPhotoRepairCandidates(sheetRows);

    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({
      rowNumber: 65,
      externalId: "M-01-NEE-001",
      firstName: "Neev",
      lastName: "Shah",
      photoUrl: "https://i.imgur.com/TBwm434.jpeg",
      wrongImgurUrl: "https://i.imgur.com/jGusSYP.jpeg",
    });
    expect(candidates[1]).toMatchObject({
      rowNumber: 84,
      externalId: "M-99-HET-001",
      firstName: "Het",
      lastName: "Shah",
      photoUrl: "https://i.imgur.com/jGusSYP.jpeg",
      wrongImgurUrl: "https://i.imgur.com/Z1PHs0n.jpeg",
    });

    expect(skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ rowNumber: 66, externalId: "M-01-MIS-001", reason: "missing_photo_url" }),
        expect.objectContaining({ rowNumber: 100, externalId: "M-00-OK-001", reason: "already_matches_alt_column" }),
        expect.objectContaining({ rowNumber: 166, externalId: "F-00-DHR-001", reason: "non_direct_photo_url" }),
        expect.objectContaining({ rowNumber: 167, externalId: "M-00-DUP-001", reason: "duplicate_photo_url" }),
        expect.objectContaining({ rowNumber: 168, externalId: "M-00-DUP-002", reason: "duplicate_photo_url" }),
      ]),
    );
  });

  it("matches DB records deterministically by email, NRI external_profile_id, or unique NRI name and rejects ambiguity", () => {
    const dbRows = [
      {
        member_id: "m-neev",
        profile_id: "p-neev",
        external_profile_id: "M63",
        auth_email: "neevshah1273@gmail.com",
        contact_email: "umeshshahnad@gmail.com",
        first_name: "Neev",
        last_name: "Shah",
        gender: "Male",
        dob: "2001-01-01",
        current_city: "Los Angeles",
        country: "USA",
      },
      {
        member_id: "m-het-india",
        profile_id: "p-het-india",
        external_profile_id: "M-00-HET-001",
        auth_email: "hetsshah80@gmail.com",
        contact_email: "sjs5844@gmail.com",
        first_name: "Het",
        last_name: "Shah",
        gender: "Male",
        dob: "1998-01-01",
        current_city: "Vadodara",
        country: "India",
      },
      {
        member_id: "m-het-nri",
        profile_id: "p-het-nri",
        external_profile_id: "M17",
        auth_email: "belautpal@gmail.com",
        contact_email: "belautpal@gmail.com",
        first_name: "Het",
        last_name: "Shah",
        gender: "Male",
        dob: "1999-01-01",
        current_city: "New York Usa",
        country: "USA",
      },
      {
        member_id: "m-ambig-1",
        profile_id: "p-ambig-1",
        external_profile_id: "M90",
        auth_email: "a1@example.com",
        contact_email: "a1@example.com",
        first_name: "Jay",
        last_name: "Shah",
        gender: "Male",
        dob: "2000-01-01",
        current_city: "Chicago",
        country: "USA",
      },
      {
        member_id: "m-ambig-2",
        profile_id: "p-ambig-2",
        external_profile_id: "M91",
        auth_email: "a2@example.com",
        contact_email: "a2@example.com",
        first_name: "Jay",
        last_name: "Shah",
        gender: "Male",
        dob: "2000-01-01",
        current_city: "Chicago",
        country: "USA",
      },
    ];

    const index = buildDbLookupIndex(dbRows);

    const neevMatch = matchSheetRowToDbRecord(
      {
        externalId: "M-01-NEE-001",
        emails: ["umeshshahnad@gmail.com", "neevshah1273@gmail.com"],
        firstName: "Neev",
        lastName: "Shah",
        yearBorn: "2001",
        city: "Los Angeles",
        gender: "Male",
      },
      index,
    );
    expect(neevMatch.record?.member_id).toBe("m-neev");
    expect(neevMatch.matchedBy).toBe("email");

    // Het Shah NRI should match m-het-nri, never m-het-india
    const hetMatch = matchSheetRowToDbRecord(
      {
        externalId: "M-99-HET-001",
        emails: [],
        firstName: "Het",
        lastName: "Shah",
        yearBorn: "1999",
        city: "New York USA",
        gender: "Male",
      },
      index,
    );
    expect(hetMatch.record?.member_id).toBe("m-het-nri");
    expect(hetMatch.matchedBy).toBe("unique_nri_name");

    // Ambiguous NRI Jay Shah without matching email/extId should be refused
    const ambigMatch = matchSheetRowToDbRecord(
      {
        externalId: "M-00-JAY-999",
        emails: ["unknown@example.com"],
        firstName: "Jay",
        lastName: "Shah",
        yearBorn: "2000",
        city: "Chicago",
        gender: "Male",
      },
      index,
    );
    expect(ambigMatch.record).toBeNull();
    expect(ambigMatch.reason).toBe("ambiguous_or_unmatched");
  });

  it("decides photo repair action safely while protecting candidate-uploaded photos", () => {
    expect(
      decidePhotoRepairAction({
        currentHash: "hash-correct",
        correctHash: "hash-correct",
        wrongHash: "hash-wrong",
        storageUpdatedAt: "2026-11-25T18:23:08Z",
        importCutoffIso: "2026-11-26T00:00:00Z",
      }),
    ).toEqual({ shouldRepair: false, reason: "already_correct" });

    expect(
      decidePhotoRepairAction({
        currentHash: "hash-wrong",
        correctHash: "hash-correct",
        wrongHash: "hash-wrong",
        storageUpdatedAt: "2026-11-30T10:00:00Z",
        importCutoffIso: "2026-11-26T00:00:00Z",
      }),
    ).toEqual({ shouldRepair: true, reason: "confirmed_wrong_imgur_hash" });

    expect(
      decidePhotoRepairAction({
        currentHash: "hash-12kb-thumb",
        correctHash: "hash-correct",
        wrongHash: null,
        storageUpdatedAt: "2026-11-25T18:23:42Z",
        importCutoffIso: "2026-11-26T00:00:00Z",
      }),
    ).toEqual({ shouldRepair: true, reason: "untouched_nov25_import" });

    expect(
      decidePhotoRepairAction({
        currentHash: "hash-user-selfie",
        correctHash: "hash-correct",
        wrongHash: "hash-wrong",
        storageUpdatedAt: "2026-11-30T10:00:00Z",
        importCutoffIso: "2026-11-26T00:00:00Z",
      }),
    ).toEqual({ shouldRepair: false, reason: "skip_candidate_uploaded_newer_photo" });
  });

  it("builds public avatar URL preserving origin prefix and updates photos array cleanly", () => {
    const url = buildPublicAvatarUrl({
      existingPhotoUrl: "https://khadayataonline.com/supabase/storage/v1/object/public/avatars/u1/avatar.jpg",
      supabaseUrl: "http://127.0.0.1:8000",
      userId: "u1",
      ext: "png",
      cacheBuster: 1733184000,
    });
    expect(url).toBe("https://khadayataonline.com/supabase/storage/v1/object/public/avatars/u1/avatar.png?t=1733184000");

    const fallbackUrl = buildPublicAvatarUrl({
      existingPhotoUrl: null,
      supabaseUrl: "http://127.0.0.1:54331/",
      userId: "u2",
      ext: "jpg",
      cacheBuster: 1733184000,
    });
    expect(fallbackUrl).toBe("http://127.0.0.1:54331/storage/v1/object/public/avatars/u2/avatar.jpg?t=1733184000");

    const updatedPhotos = buildUpdatedPhotosArray({
      newPhotoUrl: url,
      previousPhotoUrl: "https://khadayataonline.com/supabase/storage/v1/object/public/avatars/u1/avatar.jpg",
      existingPhotos: [
        "https://khadayataonline.com/supabase/storage/v1/object/public/avatars/u1/avatar.jpg",
        "https://khadayataonline.com/supabase/storage/v1/object/public/avatars/u1/avatar.jpg?old=1",
        "https://khadayataonline.com/supabase/storage/v1/object/public/matrimonial-photos/u1/extra.jpg",
      ],
    });
    expect(updatedPhotos).toEqual([
      url,
      "https://khadayataonline.com/supabase/storage/v1/object/public/matrimonial-photos/u1/extra.jpg",
    ]);
  });

  it("enforces zero DELETE FROM / TRUNCATE and uses x-upsert in repair script and workflow", () => {
    const scriptSrc = readFileSync(join(PROJECT_ROOT, "scripts/repair-nri-matrimonial-photos.mjs"), "utf8");
    const workflowSrc = readFileSync(
      join(PROJECT_ROOT, ".github/workflows/repair-nri-matrimonial-photos.yml"),
      "utf8",
    );

    expect(scriptSrc).not.toMatch(/DELETE\s+FROM|TRUNCATE\s+/i);
    expect(workflowSrc).not.toMatch(/DELETE\s+FROM|TRUNCATE\s+/i);
    expect(scriptSrc).toContain("x-upsert");
  });
});

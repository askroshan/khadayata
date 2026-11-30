import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  isIndiaMatrimonialProfile,
  formatProfileLocation,
  parseSheetTimestamp,
  categorizeLatestMatrimonialProfiles,
  type HomeMatrimonialRow,
} from "@/lib/matrimonial-blocks";
import { isPlaceholderMemberName } from "@/lib/test-members";
import { LatestMatrimonialBlocks } from "@/components/home/LatestMatrimonialBlocks";

const mockRows: HomeMatrimonialRow[] = [
  {
    id: "in-boy-old",
    created_at: "2026-01-10T10:00:00Z",
    current_city: "Ahmedabad",
    current_state: "Gujarat",
    country: "India",
    visa_type: null,
    photos: null,
    member: { first_name: "Aarav", last_name: "Shah", gender: "Male", dob: "1996-05-15", photo_url: null },
  },
  {
    id: "in-boy-new",
    created_at: "2026-11-20T10:00:00Z",
    current_city: "Vadodara",
    current_state: "Gujarat",
    country: "India",
    visa_type: null,
    photos: ["https://cdn.example.com/rohan.webp"],
    member: { first_name: "Rohan", last_name: "Patel", gender: "Male", dob: "1995-03-10", photo_url: null },
  },
  {
    id: "in-girl-1",
    created_at: "2026-11-18T10:00:00Z",
    current_city: "Surat",
    current_state: "Gujarat",
    country: "IN",
    visa_type: null,
    photos: null,
    member: { first_name: "Diya", last_name: "Shah", gender: "Female", dob: "1998-07-22", photo_url: null },
  },
  {
    id: "nri-boy-1",
    created_at: "2026-11-25T10:00:00Z",
    current_city: "Milpitas",
    current_state: "California",
    country: "USA",
    visa_type: "Work Permit/H1",
    photos: null,
    member: { first_name: "Meet", last_name: "Shah", gender: "Male", dob: "1997-01-12", photo_url: null },
  },
  {
    id: "nri-girl-1",
    created_at: "2026-11-22T10:00:00Z",
    current_city: "Toronto",
    current_state: "Ontario",
    country: "Canada",
    visa_type: "PR / Green Card",
    photos: null,
    member: { first_name: "Kavya", last_name: "Mehta", gender: "Female", dob: "1999-09-04", photo_url: null },
  },
  {
    id: "orphan-no-member",
    created_at: "2026-11-26T10:00:00Z",
    current_city: "Mumbai",
    current_state: null,
    country: "India",
    visa_type: null,
    photos: null,
    member: null,
  },
];

let mockQueryResult: { data: HomeMatrimonialRow[] | null; error: Error | null } = {
  data: mockRows,
  error: null,
};

vi.mock("@/integrations/supabase/client", () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    or: () => chain,
    not: () => chain,
    order: () => chain,
    limit: () => Promise.resolve(mockQueryResult),
  };
  return {
    supabase: {
      from: () => chain,
    },
  };
});

describe("matrimonial-blocks pure helpers", () => {
  it("detects India vs NRI profiles", () => {
    expect(isIndiaMatrimonialProfile({ country: "India" })).toBe(true);
    expect(isIndiaMatrimonialProfile({ country: "IN" })).toBe(true);
    expect(isIndiaMatrimonialProfile({ country: "USA" })).toBe(false);
    expect(isIndiaMatrimonialProfile({ country: "Canada" })).toBe(false);
    expect(isIndiaMatrimonialProfile({ country: null })).toBe(true);
  });

  it("formats current location cleanly without empty segments", () => {
    expect(formatProfileLocation({ current_city: "Vadodara", current_state: "Gujarat", country: "India" })).toBe("Vadodara, Gujarat, India");
    expect(formatProfileLocation({ current_city: "Toronto", current_state: null, country: "Canada" })).toBe("Toronto, Canada");
    expect(formatProfileLocation({ current_city: null, current_state: null, country: null })).toBe("Location not specified");
  });

  it("parses Google Sheets M/D/YYYY H:MM:SS timestamps and ISO dates", () => {
    expect(parseSheetTimestamp("1/22/2024 11:43:40")).toBe("2024-01-22T11:43:40.000Z");
    expect(parseSheetTimestamp("11/11/2024 1:20:21")).toBe("2024-11-11T01:20:21.000Z");
    expect(parseSheetTimestamp("2025-05-01T08:00:00Z")).toBe("2025-05-01T08:00:00.000Z");
    expect(parseSheetTimestamp("")).toBeNull();
    expect(parseSheetTimestamp("not-a-date")).toBeNull();
  });

  it("fills all 4 NRI boys even when many NRI girls have newer timestamps", () => {
    const manyNriGirls: HomeMatrimonialRow[] = Array.from({ length: 10 }, (_, i) => ({
      id: `nri-g-${i}`,
      created_at: `2026-11-${String(20 - i).padStart(2, "0")}T10:00:00Z`,
      current_city: "London",
      current_state: null,
      country: "UK",
      visa_type: "Citizen",
      photos: null,
      member: { first_name: `Girl${i}`, last_name: "Shah", gender: "Female", dob: "1998-01-01", photo_url: null },
    }));
    const fourNriBoys: HomeMatrimonialRow[] = Array.from({ length: 4 }, (_, i) => ({
      id: `nri-b-${i}`,
      created_at: `2026-10-${String(10 + i).padStart(2, "0")}T10:00:00Z`,
      current_city: "Dallas",
      current_state: "Texas",
      country: "USA",
      visa_type: "Work Permit/H1",
      photos: null,
      member: { first_name: `Boy${i}`, last_name: "Patel", gender: "Male", dob: "1996-01-01", photo_url: null },
    }));
    const blocks = categorizeLatestMatrimonialProfiles([...manyNriGirls, ...fourNriBoys], 4);
    expect(blocks.nriGirls).toHaveLength(4);
    expect(blocks.nriBoys).toHaveLength(4);
    expect(blocks.nriBoys.map((b) => b.id)).toEqual(["nri-b-3", "nri-b-2", "nri-b-1", "nri-b-0"]);
  });

  it("categorizes and sorts by join date (created_at DESC) into 4 blocks", () => {
    const blocks = categorizeLatestMatrimonialProfiles(mockRows, 1);
    expect(blocks.indianBoys.map((p) => p.id)).toEqual(["in-boy-new"]);
    expect(blocks.indianGirls.map((p) => p.id)).toEqual(["in-girl-1"]);
    expect(blocks.nriBoys.map((p) => p.id)).toEqual(["nri-boy-1"]);
    expect(blocks.nriGirls.map((p) => p.id)).toEqual(["nri-girl-1"]);
  });

  it("identifies placeholder member names via isPlaceholderMemberName", () => {
    expect(isPlaceholderMemberName({ first_name: "Member", last_name: "Member" })).toBe(true);
    expect(isPlaceholderMemberName({ first_name: "Pending", last_name: "Verification" })).toBe(true);
    expect(isPlaceholderMemberName({ first_name: "", last_name: "" })).toBe(true);
    expect(isPlaceholderMemberName({ first_name: "member", last_name: "Shah" })).toBe(true);
    expect(isPlaceholderMemberName({ first_name: "Aarav", last_name: "Shah" })).toBe(false);
    expect(isPlaceholderMemberName({ first_name: "DHRUVIL", last_name: "JIGNESH SHAH" })).toBe(false);
  });

  it("excludes Member Member and Pending Verification stub rows from categorized blocks", () => {
    const withStubs: HomeMatrimonialRow[] = [
      {
        id: "stub-in-girl",
        created_at: "2026-11-29T12:00:00Z",
        current_city: "Ahmedabad",
        current_state: "Gujarat",
        country: "India",
        visa_type: null,
        photos: null,
        member: { first_name: "Member", last_name: "Member", gender: "Female", dob: "1999-08-29", photo_url: null },
      },
      {
        id: "stub-nri-boy",
        created_at: "2026-11-29T12:00:00Z",
        current_city: "Herndon",
        current_state: "VA",
        country: "USA",
        visa_type: "Citizen",
        photos: null,
        member: { first_name: "Pending", last_name: "Verification", gender: "Male", dob: "1995-01-01", photo_url: null },
      },
      ...mockRows,
    ];
    const blocks = categorizeLatestMatrimonialProfiles(withStubs, 4);
    const allIds = [
      ...blocks.indianBoys,
      ...blocks.indianGirls,
      ...blocks.nriBoys,
      ...blocks.nriGirls,
    ].map((b) => b.id);
    expect(allIds).not.toContain("stub-in-girl");
    expect(allIds).not.toContain("stub-nri-boy");
    expect(blocks.indianGirls.map((p) => p.id)).toEqual(["in-girl-1"]);
    expect(blocks.nriBoys.map((p) => p.id)).toEqual(["nri-boy-1"]);
  });

  it("prioritizes profiles with photos over newer photo-less profiles and falls back only when needed", () => {
    const rows: HomeMatrimonialRow[] = [
      {
        id: "in-girl-no-photo-newer",
        created_at: "2026-11-28T10:00:00Z",
        current_city: "Surat",
        current_state: "Gujarat",
        country: "India",
        visa_type: null,
        photos: null,
        member: { first_name: "Mahima", last_name: "Parikh", gender: "Female", dob: "1998-01-01", photo_url: null },
      },
      {
        id: "in-girl-with-photo-older",
        created_at: "2026-11-10T10:00:00Z",
        current_city: "Ahmedabad",
        current_state: "Gujarat",
        country: "India",
        visa_type: null,
        photos: ["https://cdn.example.com/diya.jpg"],
        member: { first_name: "Diya", last_name: "Shah", gender: "Female", dob: "1998-07-22", photo_url: null },
      },
    ];
    const limitOne = categorizeLatestMatrimonialProfiles(rows, 1);
    expect(limitOne.indianGirls.map((p) => p.id)).toEqual(["in-girl-with-photo-older"]);

    const limitTwo = categorizeLatestMatrimonialProfiles(rows, 2);
    expect(limitTwo.indianGirls.map((p) => p.id)).toEqual([
      "in-girl-with-photo-older",
      "in-girl-no-photo-newer",
    ]);
  });

  it("prefers canonical member.photo_url over row.photos[0] when both exist", () => {
    const rows: HomeMatrimonialRow[] = [
      {
        id: "in-boy-both",
        created_at: "2026-11-20T10:00:00Z",
        current_city: "Ahmedabad",
        current_state: "Gujarat",
        country: "India",
        visa_type: null,
        photos: ["https://cdn.example.com/legacy-mat.jpg"],
        member: {
          first_name: "Rohan",
          last_name: "Patel",
          gender: "Male",
          dob: "1995-03-10",
          photo_url: "https://cdn.example.com/canonical-avatar.webp",
        },
      },
    ];
    const blocks = categorizeLatestMatrimonialProfiles(rows, 1);
    expect(blocks.indianBoys[0].photoUrl).toBe("https://cdn.example.com/canonical-avatar.webp");
  });
});

describe("LatestMatrimonialBlocks component", () => {
  beforeEach(() => {
    mockQueryResult = { data: mockRows, error: null };
  });

  it("renders photo-bearing profiles ahead of newer photo-less profiles in the DOM", async () => {
    mockQueryResult = {
      data: [
        {
          id: "in-girl-no-photo",
          created_at: "2026-11-28T10:00:00Z",
          current_city: "Mumbai",
          current_state: "Maharashtra",
          country: "India",
          visa_type: null,
          photos: null,
          member: { first_name: "Khyati", last_name: "Gandhi", gender: "Female", dob: "1998-01-01", photo_url: null },
        },
        ...Array.from({ length: 4 }, (_, i) => ({
          id: `in-girl-photo-${i}`,
          created_at: `2026-10-${10 + i}T10:00:00Z`,
          current_city: "Ahmedabad",
          current_state: "Gujarat",
          country: "India",
          visa_type: null,
          photos: [`https://cdn.example.com/girl-${i}.jpg`],
          member: { first_name: `PhotoGirl${i}`, last_name: "Shah", gender: "Female", dob: "1999-01-01", photo_url: null },
        })),
      ],
      error: null,
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <LatestMatrimonialBlocks />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("PhotoGirl3 Shah")).toBeInTheDocument();
    });
    expect(screen.queryByText("Khyati Gandhi")).not.toBeInTheDocument();
    expect(screen.getByAltText("PhotoGirl3 Shah")).toHaveAttribute("src", "https://cdn.example.com/girl-3.jpg");
  });

  it("never renders Member Member in the DOM even when returned by Supabase", async () => {
    mockQueryResult = {
      data: [
        {
          id: "stub-leak",
          created_at: "2026-11-29T12:00:00Z",
          current_city: "Ahmedabad",
          current_state: "Gujarat",
          country: "India",
          visa_type: null,
          photos: null,
          member: { first_name: "Member", last_name: "Member", gender: "Female", dob: "1999-08-29", photo_url: null },
        },
        ...mockRows,
      ],
      error: null,
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <LatestMatrimonialBlocks />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Rohan Patel")).toBeInTheDocument();
    });

    expect(screen.queryByText(/Member\s+Member/i)).not.toBeInTheDocument();
  });

  it("renders all 4 blocks with name, age, current location, and NRI visa status", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <LatestMatrimonialBlocks />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Rohan Patel")).toBeInTheDocument();
    });

    expect(screen.getByText("Latest Indian Boys")).toBeInTheDocument();
    expect(screen.getByText("Latest Indian Girls")).toBeInTheDocument();
    expect(screen.getByText("Latest NRI Boys")).toBeInTheDocument();
    expect(screen.getByText("Latest NRI Girls")).toBeInTheDocument();

    // Locations & names
    expect(screen.getByText("Vadodara, Gujarat, India")).toBeInTheDocument();
    expect(screen.getByText("Diya Shah")).toBeInTheDocument();
    expect(screen.getByText("Meet Shah")).toBeInTheDocument();
    expect(screen.getByText("Milpitas, California, USA")).toBeInTheDocument();
    expect(screen.getByText("Kavya Mehta")).toBeInTheDocument();

    // Visa status shown for NRIs
    expect(screen.getByText("Work Permit/H1")).toBeInTheDocument();
    expect(screen.getByText("PR / Green Card")).toBeInTheDocument();
  });
});

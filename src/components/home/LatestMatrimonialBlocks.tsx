import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { MapPin, ShieldCheck, ArrowRight, Globe, Heart } from "lucide-react";
import {
  categorizeLatestMatrimonialProfiles,
  type HomeMatrimonialRow,
  type HomeMatrimonialCardItem,
} from "@/lib/matrimonial-blocks";

function MatrimonialBlockColumn({
  title,
  subtitle,
  items,
  isNri,
}: {
  title: string;
  subtitle: string;
  items: HomeMatrimonialCardItem[];
  isNri: boolean;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm overflow-hidden flex flex-col">
      <div className="px-5 py-4 border-b border-border bg-muted/40 flex items-center justify-between gap-2">
        <div>
          <h3 className="font-display font-bold text-base text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {isNri ? (
          <Globe className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
        ) : (
          <Heart className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
        )}
      </div>

      <div className="p-4 space-y-3 flex-1">
        {items.length === 0 ? (
          <p className="text-xs text-muted-foreground py-6 text-center">
            No profiles available yet.
          </p>
        ) : (
          items.map((item) => (
            <Link
              key={item.id}
              to={`/matrimonial/${item.id}`}
              className="flex items-start gap-3 p-3 rounded-xl border border-border/70 bg-background hover:border-primary/40 hover:shadow-sm transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {item.photoUrl ? (
                <img
                  src={item.photoUrl}
                  alt={item.name}
                  width={48}
                  height={48}
                  className="w-12 h-12 rounded-full object-cover object-top border border-border shrink-0 bg-muted"
                />
              ) : (
                <div
                  aria-hidden="true"
                  className="w-12 h-12 rounded-full gradient-warm flex items-center justify-center text-primary-foreground font-bold text-sm shrink-0"
                >
                  {item.initials}
                </div>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-sm text-foreground truncate">{item.name}</p>
                  {item.age !== null && (
                    <span className="text-xs font-medium text-muted-foreground shrink-0">
                      {item.age} yrs
                    </span>
                  )}
                </div>

                <p className="mt-1 text-xs text-muted-foreground flex items-center gap-1 truncate">
                  <MapPin className="w-3.5 h-3.5 shrink-0 text-primary/80" aria-hidden="true" />
                  <span className="truncate">{item.location}</span>
                </p>

                {isNri && item.visaStatus && (
                  <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary">
                    <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.visaStatus}</span>
                  </p>
                )}
              </div>
            </Link>
          ))
        )}
      </div>
    </div>
  );
}

export function LatestMatrimonialBlocks() {
  const { data: rows = [] } = useQuery({
    queryKey: ["home-latest-matrimonial-blocks"],
    queryFn: async () => {
      const selectCols = `
        id, created_at, current_city, current_state, country, visa_type, photos,
        member:members!matrimonial_profiles_member_id_fkey(
          first_name, last_name, gender, dob, birth_year, birth_month, photo_url
        )
      `;
      const [indiaRes, nriRes] = await Promise.all([
        supabase
          .from("matrimonial_profiles")
          .select(selectCols)
          .eq("visibility", "members")
          .eq("suspended", false)
          .eq("is_deleted", false)
          .or("country.ilike.india,country.ilike.in,country.is.null")
          .order("created_at", { ascending: false })
          .limit(200),
        supabase
          .from("matrimonial_profiles")
          .select(selectCols)
          .eq("visibility", "members")
          .eq("suspended", false)
          .eq("is_deleted", false)
          .not("country", "is", null)
          .not("country", "ilike", "india")
          .not("country", "ilike", "in")
          .order("created_at", { ascending: false })
          .limit(200),
      ]);
      if (indiaRes.error) throw indiaRes.error;
      if (nriRes.error) throw nriRes.error;
      return [...(indiaRes.data ?? []), ...(nriRes.data ?? [])] as unknown as HomeMatrimonialRow[];
    },
  });

  const blocks = categorizeLatestMatrimonialProfiles(rows, 4);

  return (
    <section
      aria-labelledby="latest-matrimonial-heading"
      className="bg-background py-16 px-4 sm:px-6 lg:px-8 border-y border-border/60"
    >
      <div className="max-w-7xl mx-auto">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">
              Community Matrimonial
            </p>
            <h2
              id="latest-matrimonial-heading"
              className="mt-1 text-2xl sm:text-3xl font-display font-bold text-foreground"
            >
              Latest Matrimonial Profiles
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Recently joined verified Indian and NRI profiles across the Khadayata community.
            </p>
          </div>

          <Link
            to="/matrimonial"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md px-2 py-2 min-h-[44px]"
          >
            View all matrimonial profiles
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-6">
          <MatrimonialBlockColumn
            title="Latest Indian Boys"
            subtitle="Recently joined in India"
            items={blocks.indianBoys}
            isNri={false}
          />
          <MatrimonialBlockColumn
            title="Latest Indian Girls"
            subtitle="Recently joined in India"
            items={blocks.indianGirls}
            isNri={false}
          />
          <MatrimonialBlockColumn
            title="Latest NRI Boys"
            subtitle="Recently joined abroad"
            items={blocks.nriBoys}
            isNri={true}
          />
          <MatrimonialBlockColumn
            title="Latest NRI Girls"
            subtitle="Recently joined abroad"
            items={blocks.nriGirls}
            isNri={true}
          />
        </div>
      </div>
    </section>
  );
}

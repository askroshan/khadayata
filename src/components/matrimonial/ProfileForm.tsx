import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { AvatarUpload } from "@/components/AvatarUpload";
import { ChevronRight, Star, UserCheck } from "lucide-react";
import { safeErrorMessage } from "@/lib/error-utils";
import { resolveMemberPhotoUrl } from "@/lib/member-photo";
import { syncMemberPhotoEverywhere } from "@/lib/member-photo-sync";
import {
  CITIZENSHIP_OPTIONS,
  parseCitizenships,
  formatCitizenships,
  normalizeCitizenshipToken,
} from "@/lib/citizenship";
import {
  MatrimonialProfile, MARITAL_STATUS, DIETS, COMPLEXIONS, MANGLIK, BLOOD_GROUPS,
  FAMILY_TYPES, FAMILY_STATUS, RASHIS, NAKSHATRAS, HOBBIES, GLASSES_OPTIONS,
  DRIVING_OPTIONS, EDUCATION_LEVELS, VISA_TYPES, CURRENCIES, PARENTS_MARITAL_STATUS,
  cmToFeetInches
} from "./constants";
import { choicesIncludingSelected, matrimonialFormDraft, optionsIncludingCurrent, preserveStructuredValue } from "@/lib/matrimonial-form-draft";

export const PROFILE_FORM_PARTNER_STEP = 4;

export function ProfileForm({
  initial,
  memberId,
  currentPhotoUrl,
  initials,
  onSuccess,
  initialStep = 0,
}: {
  initial?: MatrimonialProfile | null;
  memberId: string;
  currentPhotoUrl?: string | null;
  initials?: string;
  onSuccess: () => void;
  initialStep?: number;
}) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const isEdit = !!initial;
  const prefs = (initial?.preferences ?? {}) as Record<string, unknown>;
  const draft = matrimonialFormDraft(initial);
  const [photoUrl, setPhotoUrl] = useState<string | null>(() =>
    resolveMemberPhotoUrl(currentPhotoUrl ?? initial?.member?.photo_url, initial?.photos),
  );

  useEffect(() => {
    const resolved = resolveMemberPhotoUrl(
      currentPhotoUrl ?? initial?.member?.photo_url,
      initial?.photos,
    );
    if (resolved) setPhotoUrl(resolved);
  }, [currentPhotoUrl, initial?.member?.photo_url, initial?.photos]);

  const handlePhotoUpload = async (url: string) => {
    if (!memberId) return;
    await syncMemberPhotoEverywhere({
      memberId,
      newPhotoUrl: url,
      previousPhotoUrl: photoUrl,
      matrimonialProfileId: initial?.id,
      existingPhotos: initial?.photos,
      queryClient,
    });
    setPhotoUrl(url);
  };

  const [about, setAbout] = useState(draft.about);
  const [heightCm, setHeightCm] = useState(draft.heightCm);
  const [weightKg, setWeightKg] = useState(draft.weightKg);
  const [complexion, setComplexion] = useState(draft.complexion);
  const [bloodGroup, setBloodGroup] = useState(draft.bloodGroup);
  const [diet, setDiet] = useState(draft.diet);
  const [maritalStatus, setMaritalStatus] = useState(draft.maritalStatus);
  const [glasses, setGlasses] = useState(draft.glasses);
  const [driving, setDriving] = useState(draft.driving);
  const [hobbies, setHobbies] = useState<string[]>(draft.hobbies);
  const [contactNumber, setContactNumber] = useState(draft.contactNumber);
  const [whatsappNumber, setWhatsappNumber] = useState(draft.whatsappNumber);
  const [contactEmail, setContactEmail] = useState(draft.contactEmail);
  const [currentCity, setCurrentCity] = useState(draft.currentCity);
  const [currentState, setCurrentState] = useState(draft.currentState);
  const [citizenships, setCitizenships] = useState<string[]>(draft.citizenships);
  const [customCitizenship, setCustomCitizenship] = useState("");
  const [country, setCountry] = useState(draft.country);
  const [birthCountry, setBirthCountry] = useState(draft.birthCountry);
  const [visaType, setVisaType] = useState(draft.visaType);
  const [firstLanguage, setFirstLanguage] = useState(draft.firstLanguage);
  const [languagesSpoken, setLanguagesSpoken] = useState(draft.languagesSpoken);
  const [smokingHabits, setSmokingHabits] = useState(draft.smokingHabits);
  const [drinkingHabits, setDrinkingHabits] = useState(draft.drinkingHabits);
  const [healthDisclosure, setHealthDisclosure] = useState(draft.healthDisclosure);
  const [videoUrl, setVideoUrl] = useState(draft.videoUrl);
  const [khadayataVaishnav, setKhadayataVaishnav] = useState(draft.khadayataVaishnav);
  const [educationLevel, setEducationLevel] = useState(draft.educationLevel);
  const [educationField, setEducationField] = useState(draft.educationField);
  const [positionTitle, setPositionTitle] = useState(draft.positionTitle);
  const [businessName, setBusinessName] = useState(draft.businessName);
  const [employmentType, setEmploymentType] = useState(draft.employmentType);
  const [income, setIncome] = useState(draft.income);
  const [incomeCurrency, setIncomeCurrency] = useState(draft.incomeCurrency);
  const [linkedinUrl, setLinkedinUrl] = useState(draft.linkedinUrl);
  const [manglik, setManglik] = useState(draft.manglik);
  const [gotra, setGotra] = useState(draft.gotra);
  const [nakshatra, setNakshatra] = useState(draft.nakshatra);
  const [rashi, setRashi] = useState(draft.rashi);
  const [nativePlace, setNativePlace] = useState(draft.nativePlace);
  const [ekda, setEkda] = useState(draft.ekda);
  const [kuldevi, setKuldevi] = useState(draft.kuldevi);
  const [familyType, setFamilyType] = useState(draft.familyType);
  const [familyStatus, setFamilyStatus] = useState(draft.familyStatus);
  const [fatherName, setFatherName] = useState(draft.fatherName);
  const [fatherOccupation, setFatherOccupation] = useState(draft.fatherOccupation);
  const [motherName, setMotherName] = useState(draft.motherName);
  const [motherOccupation, setMotherOccupation] = useState(draft.motherOccupation);
  const [parentsMaritalStatus, setParentsMaritalStatus] = useState(draft.parentsMaritalStatus);
  const [siblings, setSiblings] = useState(draft.siblings);
  const [brothersCount, setBrothersCount] = useState(draft.brothersCount);
  const [sistersCount, setSistersCount] = useState(draft.sistersCount);
  const [parentContact, setParentContact] = useState(draft.parentContact);
  const [minAge, setMinAge] = useState(draft.minAge);
  const [maxAge, setMaxAge] = useState(draft.maxAge);
  const [ageRange, setAgeRange] = useState(draft.ageRange);
  const [minHeight, setMinHeight] = useState(draft.minHeight);
  const [maxHeight, setMaxHeight] = useState(draft.maxHeight);
  const [prefDiet, setPrefDiet] = useState(draft.prefDiet);
  const [prefMarital, setPrefMarital] = useState(draft.prefMarital);
  const [prefManglik, setPrefManglik] = useState(draft.prefManglik);
  const [prefEducation, setPrefEducation] = useState(draft.prefEducation);
  const [prefOccupation, setPrefOccupation] = useState(draft.prefOccupation);
  const [prefGender, setPrefGender] = useState(draft.prefGender);
  const [prefCitizenship, setPrefCitizenship] = useState(draft.prefCitizenship);
  const [prefLocation, setPrefLocation] = useState(draft.prefLocation);
  const [partnerOtherAspects, setPartnerOtherAspects] = useState(draft.partnerOtherAspects);

  const [step, setStep] = useState(initialStep);
  const [saving, setSaving] = useState(false);

  const toggleCitizenship = (countryLabel: string) => {
    const normalized = normalizeCitizenshipToken(countryLabel);
    if (!normalized) return;
    setCitizenships((prev) =>
      prev.some((c) => c.toLowerCase() === normalized.toLowerCase())
        ? prev.filter((c) => c.toLowerCase() !== normalized.toLowerCase())
        : [...prev, normalized],
    );
  };

  const addCustomCitizenship = () => {
    const parsed = parseCitizenships(customCitizenship);
    if (parsed.length === 0) return;
    setCitizenships((prev) => formatCitizenships([...prev, ...parsed])?.split(", ") ?? prev);
    setCustomCitizenship("");
  };

  const availableCitizenshipChoices = Array.from(
    new Set([...CITIZENSHIP_OPTIONS, ...citizenships]),
  );

  const FORM_STEPS = ["Personal & Lifestyle", "Education & Career", "Kundali & Background", "Family", "Partner Preferences"];

  const save = async () => {
    setSaving(true);
    const trimmedOtherAspects = partnerOtherAspects.trim() || null;
    const payload = {
      member_id: memberId,
      about: about.trim() || null,
      height_cm: heightCm ? Math.round(Number(heightCm)) : null,
      weight_kg: weightKg ? Math.round(Number(weightKg)) : null,
      complexion: complexion || null,
      blood_group: bloodGroup || null,
      diet: diet || null,
      marital_status: maritalStatus || null,
      glasses: glasses || null,
      driving: driving || null,
      current_city: currentCity.trim() || null,
      current_state: currentState.trim() || null,
      citizenship: formatCitizenships(citizenships),
      country: country.trim() || null,
      visa_type: visaType || null,
      education_level: educationLevel || null,
      education_field: educationField.trim() || null,
      position_title: positionTitle.trim() || null,
      business_name: businessName.trim() || null,
      income: income ? Number(income) : null,
      income_currency: incomeCurrency || "INR",
      linkedin_url: linkedinUrl.trim() || null,
      contact_number: contactNumber.trim() || null,
      whatsapp_number: whatsappNumber.trim() || null,
      contact_email: contactEmail.trim() || null,
      birth_country: birthCountry.trim() || null,
      first_language: firstLanguage.trim() || null,
      languages_spoken: languagesSpoken.split(",").map((item) => item.trim()).filter((item) => item !== ""),
      smoking_habits: smokingHabits.trim() || null,
      drinking_habits: drinkingHabits.trim() || null,
      health_disclosure: healthDisclosure.trim() || null,
      video_url: videoUrl.trim() || null,
      is_khadayata_vaishnav: khadayataVaishnav !== "No",
      employment_type: employmentType.trim() || null,
      brothers_count: brothersCount.trim() === "" ? null : Math.round(Number(brothersCount)),
      sisters_count: sistersCount.trim() === "" ? null : Math.round(Number(sistersCount)),
      manglik: manglik || null,
      gotra: gotra.trim() || null,
      nakshatra: nakshatra || null,
      rashi: rashi || null,
      native_place: nativePlace.trim() || null,
      ekda: ekda.trim() || null,
      kuldevi: kuldevi.trim() || null,
      family_type: familyType || null,
      family_status: familyStatus || null,
      father_name: fatherName.trim() || null,
      father_occupation: fatherOccupation.trim() || null,
      mother_name: motherName.trim() || null,
      mother_occupation: motherOccupation.trim() || null,
      parents_marital_status: parentsMaritalStatus || null,
      siblings: siblings.trim() || null,
      parent_contact: parentContact.trim() || null,
      hobbies: hobbies.length > 0 ? hobbies : null,
      partner_preferences_summary: trimmedOtherAspects,
      preferences: {
        ...prefs,
        min_age: minAge ? Number(minAge) : null,
        max_age: maxAge ? Number(maxAge) : null,
        age_min: minAge ? Number(minAge) : (prefs.age_min ?? null),
        age_max: maxAge ? Number(maxAge) : (prefs.age_max ?? null),
        age_range: preserveStructuredValue(ageRange, prefs.age_range),
        min_height: minHeight ? Number(minHeight) : null,
        max_height: maxHeight ? Number(maxHeight) : null,
        preferred_diet: prefDiet || null,
        preferred_marital_status: prefMarital || null,
        preferred_manglik: prefManglik || null,
        preferred_education: prefEducation.trim() || null,
        preferred_occupation: prefOccupation.trim() || null,
        gender: preserveStructuredValue(prefGender, prefs.gender),
        citizenship: preserveStructuredValue(prefCitizenship, prefs.citizenship),
        location: preserveStructuredValue(prefLocation, prefs.location),
        other_aspects: trimmedOtherAspects,
      },
    };

    let error;
    if (isEdit) {
      ({ error } = await supabase.from("matrimonial_profiles").update(payload).eq("id", initial!.id));
    } else {
      ({ error } = await supabase.from("matrimonial_profiles").insert(payload));
    }

    setSaving(false);
    if (error) {
      toast({ title: "Error", description: safeErrorMessage(error, "We could not save your profile. Please try again."), variant: "destructive" });
    } else {
      toast({ title: isEdit ? "Profile updated!" : "Profile created!" });
      queryClient.invalidateQueries({ queryKey: ["my-matrimonial"] });
      queryClient.invalidateQueries({ queryKey: ["matrimonial-profiles"] });
      onSuccess();
    }
  };

  return (
    <div className="space-y-6">
      {/* Step indicator */}
      <div className="flex items-center gap-1 overflow-x-auto">
        {FORM_STEPS.map((s, i) => (
          <button
            key={s}
            onClick={() => setStep(i)}
            className={`flex-1 text-center py-2 text-[10px] sm:text-xs font-medium rounded-lg transition-all whitespace-nowrap px-1 ${
              i === step ? "gradient-warm text-primary-foreground shadow-md" : i < step ? "bg-secondary/20 text-secondary" : "bg-muted text-muted-foreground"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {/* Step 0: Personal & Lifestyle */}
      {step === 0 && (
        <div className="space-y-4">
          <div className="flex items-center gap-4 p-3 rounded-lg border border-border bg-muted/20">
            <AvatarUpload
              currentUrl={photoUrl}
              onUploadComplete={handlePhotoUpload}
              size="md"
              initials={initials || `${initial?.member?.first_name?.[0] ?? ""}${initial?.member?.last_name?.[0] ?? ""}`}
            />
            <div className="text-xs text-muted-foreground space-y-0.5">
              <p className="font-medium text-foreground text-sm">Profile Photo</p>
              <p>Upload a clear, recent photo. It is shown on your matrimonial card and profile.</p>
            </div>
          </div>
          <div>
            <Label htmlFor="profile-about">About Me / Bio</Label>
            <Textarea id="profile-about" placeholder="Tell potential matches about yourself..." value={about} onChange={(e) => setAbout(e.target.value)} className="mt-1.5 min-h-[80px]" maxLength={1000} />
            <p className="text-xs text-muted-foreground mt-1">{about.length}/1000</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <Label htmlFor="profile-height">Height (cm)</Label>
              <Input id="profile-height" type="number" placeholder="165" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} min={120} max={220} className="mt-1.5" />
              {heightCm && <p className="text-xs text-muted-foreground mt-0.5">{cmToFeetInches(Number(heightCm))}</p>}
            </div>
            <div>
              <Label htmlFor="profile-weight">Weight (kg)</Label>
              <Input id="profile-weight" type="number" placeholder="65" value={weightKg} onChange={(e) => setWeightKg(e.target.value)} min={30} max={200} className="mt-1.5" />
            </div>
            <div>
              <Label htmlFor="profile-complexion">Complexion</Label>
              <Select value={complexion} onValueChange={setComplexion}><SelectTrigger id="profile-complexion" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(COMPLEXIONS, complexion).map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-blood">Blood Group</Label>
              <Select value={bloodGroup} onValueChange={setBloodGroup}><SelectTrigger id="profile-blood" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(BLOOD_GROUPS, bloodGroup).map(b => <SelectItem key={b} value={b}>{b}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-diet">Diet</Label>
              <Select value={diet} onValueChange={setDiet}><SelectTrigger id="profile-diet" className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent>{optionsIncludingCurrent(DIETS, diet).map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-marital">Marital Status</Label>
              <Select value={maritalStatus} onValueChange={setMaritalStatus}><SelectTrigger id="profile-marital" className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent>{optionsIncludingCurrent(MARITAL_STATUS, maritalStatus).map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-glasses">Glasses</Label>
              <Select value={glasses} onValueChange={setGlasses}><SelectTrigger id="profile-glasses" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(GLASSES_OPTIONS, glasses).map(g => <SelectItem key={g} value={g}>{g}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-driving">Driving</Label>
              <Select value={driving} onValueChange={setDriving}><SelectTrigger id="profile-driving" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(DRIVING_OPTIONS, driving).map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent></Select>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <Label htmlFor="profile-contact">Contact Number</Label>
              <Input id="profile-contact" placeholder="e.g., +91 98765 43210" value={contactNumber} onChange={(e) => setContactNumber(e.target.value)} className="mt-1.5" maxLength={20} />
            </div>
            <div>
              <Label htmlFor="profile-whatsapp">WhatsApp Number</Label>
              <Input id="profile-whatsapp" placeholder="e.g., +91 98765 43210" value={whatsappNumber} onChange={(e) => setWhatsappNumber(e.target.value)} className="mt-1.5" maxLength={20} />
            </div>
            <div>
              <Label htmlFor="profile-email">Contact Email</Label>
              <Input id="profile-email" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} className="mt-1.5" maxLength={200} />
            </div>
            <div>
              <Label htmlFor="profile-city">Current City</Label>
              <Input id="profile-city" placeholder="e.g., Mumbai" value={currentCity} onChange={(e) => setCurrentCity(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-state">Current State</Label>
              <Input id="profile-state" placeholder="e.g., Maharashtra" value={currentState} onChange={(e) => setCurrentState(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-country">Country</Label>
              <Input id="profile-country" placeholder="e.g., India" value={country} onChange={(e) => setCountry(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-birth-country">Birth Country</Label>
              <Input id="profile-birth-country" value={birthCountry} onChange={(e) => setBirthCountry(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-first-language">First Language</Label>
              <Input id="profile-first-language" value={firstLanguage} onChange={(e) => setFirstLanguage(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-languages">Languages Spoken</Label>
              <Input id="profile-languages" value={languagesSpoken} onChange={(e) => setLanguagesSpoken(e.target.value)} className="mt-1.5" maxLength={200} />
            </div>
            <div>
              <Label htmlFor="profile-smoking">Smoking Habits</Label>
              <Input id="profile-smoking" value={smokingHabits} onChange={(e) => setSmokingHabits(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-drinking">Drinking Habits</Label>
              <Input id="profile-drinking" value={drinkingHabits} onChange={(e) => setDrinkingHabits(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-health">Health Disclosure</Label>
              <Input id="profile-health" value={healthDisclosure} onChange={(e) => setHealthDisclosure(e.target.value)} className="mt-1.5" maxLength={300} />
            </div>
            <div>
              <Label htmlFor="profile-video">Video URL</Label>
              <Input id="profile-video" value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} className="mt-1.5" maxLength={300} />
            </div>
            <div>
              <Label htmlFor="profile-vaishnav">Khadayata Vaishnav</Label>
              <Select value={khadayataVaishnav} onValueChange={setKhadayataVaishnav}><SelectTrigger id="profile-vaishnav" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(["Yes", "No"], khadayataVaishnav).map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent></Select>
            </div>
          </div>
          <div>
            <Label>Citizenship / Passports (select multiple for dual citizenship)</Label>
            <div className="flex flex-wrap gap-2 mt-1.5" role="group" aria-label="Citizenship selection">
              {availableCitizenshipChoices.map((c) => {
                const selected = citizenships.some((x) => x.toLowerCase() === c.toLowerCase());
                return (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleCitizenship(c)}
                    className={`min-h-[44px] px-3 py-1.5 rounded-full text-xs font-medium transition-all border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      selected
                        ? "gradient-warm text-primary-foreground border-transparent shadow-sm"
                        : "bg-background text-muted-foreground border-border hover:border-secondary/50"
                    }`}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2 mt-2 max-w-sm">
              <Input
                placeholder="Add another country (e.g., Germany)"
                value={customCitizenship}
                onChange={(e) => setCustomCitizenship(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addCustomCitizenship();
                  }
                }}
                maxLength={100}
              />
              <Button type="button" variant="outline" className="min-h-[44px] shrink-0" onClick={addCustomCitizenship}>
                Add
              </Button>
            </div>
          </div>
          <div>
            <Label>Hobbies & Interests</Label>
            <div className="flex flex-wrap gap-2 mt-1.5">
              {choicesIncludingSelected(HOBBIES, hobbies).map(h => (
                <button
                  key={h} type="button"
                  aria-pressed={hobbies.includes(h)}
                  onClick={() => setHobbies(hobbies.includes(h) ? hobbies.filter(x => x !== h) : [...hobbies, h])}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium transition-all border ${hobbies.includes(h) ? "gradient-warm text-primary-foreground border-transparent shadow-sm" : "bg-background text-muted-foreground border-border hover:border-secondary/50"}`}
                >
                  {h}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Step 1: Education & Career */}
      {step === 1 && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div>
              <Label htmlFor="profile-education">Education Level</Label>
              <Select value={educationLevel} onValueChange={setEducationLevel}><SelectTrigger id="profile-education" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(EDUCATION_LEVELS, educationLevel).map(e => <SelectItem key={e} value={e}>{e}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-field">Field of Study</Label>
              <Input id="profile-field" placeholder="e.g., Computer Science" value={educationField} onChange={(e) => setEducationField(e.target.value)} className="mt-1.5" maxLength={200} />
            </div>
            <div>
              <Label htmlFor="profile-position">Position / Job Title</Label>
              <Input id="profile-position" placeholder="e.g., Software Engineer" value={positionTitle} onChange={(e) => setPositionTitle(e.target.value)} className="mt-1.5" maxLength={200} />
            </div>
            <div>
              <Label htmlFor="profile-business">Company / Business</Label>
              <Input id="profile-business" placeholder="e.g., Tata Consultancy" value={businessName} onChange={(e) => setBusinessName(e.target.value)} className="mt-1.5" maxLength={200} />
            </div>
            <div>
              <Label htmlFor="profile-income">Annual Income</Label>
              <div className="flex gap-2 mt-1.5">
                <Select value={incomeCurrency} onValueChange={setIncomeCurrency}>
                  <SelectTrigger id="profile-currency" aria-label="Income currency" className="w-20"><SelectValue /></SelectTrigger>
                  <SelectContent>{optionsIncludingCurrent(CURRENCIES, incomeCurrency).map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                </Select>
                <Input id="profile-income" type="number" placeholder="e.g., 1200000" value={income} onChange={(e) => setIncome(e.target.value)} />
              </div>
            </div>
            <div>
              <Label htmlFor="profile-employment">Employment Type</Label>
              <Input id="profile-employment" value={employmentType} onChange={(e) => setEmploymentType(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-visa">Visa Type</Label>
              <Select value={visaType} onValueChange={setVisaType}><SelectTrigger id="profile-visa" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(VISA_TYPES, visaType).map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent></Select>
            </div>
            <div className="col-span-2 sm:col-span-3">
              <Label htmlFor="profile-linkedin">LinkedIn URL</Label>
              <Input id="profile-linkedin" placeholder="https://linkedin.com/in/yourprofile" value={linkedinUrl} onChange={(e) => setLinkedinUrl(e.target.value)} className="mt-1.5" maxLength={300} />
            </div>
          </div>
        </div>
      )}

      {/* Step 2: Kundali / Background */}
      {step === 2 && (
        <Card className="bg-amber-50/50 dark:bg-amber-950/20 border-amber-200/50">
          <CardContent className="pt-5">
            <h4 className="font-display font-semibold flex items-center gap-2 mb-4 text-amber-800 dark:text-amber-200">
              <Star className="w-4 h-4" /> Kundali Details
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <Label htmlFor="profile-manglik">Manglik</Label>
                <Select value={manglik} onValueChange={setManglik}><SelectTrigger id="profile-manglik" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(MANGLIK, manglik).map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
              </div>
              <div>
                <Label htmlFor="profile-gotra">Gotra</Label>
                <Input id="profile-gotra" placeholder="e.g., Kashyap" value={gotra} onChange={(e) => setGotra(e.target.value)} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="profile-rashi">Rashi (Moon Sign)</Label>
                <Select value={rashi} onValueChange={setRashi}><SelectTrigger id="profile-rashi" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(RASHIS, rashi).map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent></Select>
              </div>
              <div>
                <Label htmlFor="profile-nakshatra">Nakshatra (Birth Star)</Label>
                <Select value={nakshatra} onValueChange={setNakshatra}><SelectTrigger id="profile-nakshatra" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(NAKSHATRAS, nakshatra).map(n => <SelectItem key={n} value={n}>{n}</SelectItem>)}</SelectContent></Select>
              </div>
              <div>
                <Label htmlFor="profile-native">Native Place</Label>
                <Input id="profile-native" placeholder="e.g., Rajkot, Gujarat" value={nativePlace} onChange={(e) => setNativePlace(e.target.value)} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="profile-ekda">Ekda</Label>
                <Input id="profile-ekda" placeholder="e.g., Ekda name" value={ekda} onChange={(e) => setEkda(e.target.value)} className="mt-1.5" maxLength={100} />
              </div>
              <div>
                <Label htmlFor="profile-kuldevi">Kuldevi</Label>
                <Input id="profile-kuldevi" placeholder="e.g., Kuldevi name" value={kuldevi} onChange={(e) => setKuldevi(e.target.value)} className="mt-1.5" maxLength={100} />
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Step 3: Family */}
      {step === 3 && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <Label htmlFor="profile-family-type">Family Type</Label>
              <Select value={familyType} onValueChange={setFamilyType}><SelectTrigger id="profile-family-type" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(FAMILY_TYPES, familyType).map(f => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-family-status">Family Status</Label>
              <Select value={familyStatus} onValueChange={setFamilyStatus}><SelectTrigger id="profile-family-status" className="mt-1.5"><SelectValue placeholder="Select..." /></SelectTrigger><SelectContent>{optionsIncludingCurrent(FAMILY_STATUS, familyStatus).map(f => <SelectItem key={f} value={f}>{f}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-father">Father's Name</Label>
              <Input id="profile-father" placeholder="e.g., Rameshbhai" value={fatherName} onChange={(e) => setFatherName(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-father-job">Father's Profession</Label>
              <Input id="profile-father-job" placeholder="e.g., Business Owner" value={fatherOccupation} onChange={(e) => setFatherOccupation(e.target.value)} className="mt-1.5" />
            </div>
            <div>
              <Label htmlFor="profile-mother">Mother's Name</Label>
              <Input id="profile-mother" placeholder="e.g., Sumitraben" value={motherName} onChange={(e) => setMotherName(e.target.value)} className="mt-1.5" maxLength={100} />
            </div>
            <div>
              <Label htmlFor="profile-mother-job">Mother's Profession</Label>
              <Input id="profile-mother-job" placeholder="e.g., Homemaker" value={motherOccupation} onChange={(e) => setMotherOccupation(e.target.value)} className="mt-1.5" />
            </div>
            <div>
              <Label htmlFor="profile-parents">Parents' Marital Status</Label>
              <Select value={parentsMaritalStatus} onValueChange={setParentsMaritalStatus}><SelectTrigger id="profile-parents" className="mt-1.5"><SelectValue /></SelectTrigger><SelectContent>{optionsIncludingCurrent(PARENTS_MARITAL_STATUS, parentsMaritalStatus).map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
            </div>
            <div>
              <Label htmlFor="profile-siblings">Siblings</Label>
              <Input id="profile-siblings" placeholder="e.g., 1 Elder Brother (Married)" value={siblings} onChange={(e) => setSiblings(e.target.value)} className="mt-1.5" />
            </div>
            <div>
              <Label htmlFor="profile-brothers">Brothers</Label>
              <Input id="profile-brothers" type="number" value={brothersCount} onChange={(e) => setBrothersCount(e.target.value)} className="mt-1.5" min={0} />
            </div>
            <div>
              <Label htmlFor="profile-sisters">Sisters</Label>
              <Input id="profile-sisters" type="number" value={sistersCount} onChange={(e) => setSistersCount(e.target.value)} className="mt-1.5" min={0} />
            </div>
            <div>
              <Label htmlFor="profile-parent-contact">Parent's Contact Number</Label>
              <Input id="profile-parent-contact" placeholder="e.g., +91 98765 43210" value={parentContact} onChange={(e) => setParentContact(e.target.value)} className="mt-1.5" maxLength={20} />
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Partner Preferences */}
      {step === 4 && (
        <Card className="bg-pink-50/50 dark:bg-pink-950/20 border-pink-200/50">
          <CardContent className="pt-5">
            <h4 className="font-display font-semibold flex items-center gap-2 mb-4 text-pink-800 dark:text-pink-200">
              <UserCheck className="w-4 h-4" /> Partner Preferences
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <Label htmlFor="partner-min-age">Min Age</Label>
                <Input id="partner-min-age" type="number" value={minAge} onChange={(e) => setMinAge(e.target.value)} min={18} max={60} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="partner-max-age">Max Age</Label>
                <Input id="partner-max-age" type="number" value={maxAge} onChange={(e) => setMaxAge(e.target.value)} min={18} max={60} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="partner-age-range">Age range</Label>
                <Input id="partner-age-range" value={ageRange} onChange={(e) => setAgeRange(e.target.value)} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="partner-min-height">Min Height (cm)</Label>
                <Input id="partner-min-height" type="number" value={minHeight} onChange={(e) => setMinHeight(e.target.value)} min={120} max={220} className="mt-1.5" />
                {minHeight && <p className="text-xs text-muted-foreground mt-0.5">{cmToFeetInches(Number(minHeight))}</p>}
              </div>
              <div>
                <Label htmlFor="partner-max-height">Max Height (cm)</Label>
                <Input id="partner-max-height" type="number" value={maxHeight} onChange={(e) => setMaxHeight(e.target.value)} min={120} max={220} className="mt-1.5" />
                {maxHeight && <p className="text-xs text-muted-foreground mt-0.5">{cmToFeetInches(Number(maxHeight))}</p>}
              </div>
              <div>
                <Label htmlFor="partner-diet">Diet Preference</Label>
                <Select value={prefDiet} onValueChange={setPrefDiet}><SelectTrigger id="partner-diet" className="mt-1.5"><SelectValue placeholder="Any" /></SelectTrigger><SelectContent>{optionsIncludingCurrent(DIETS, prefDiet).map(d => <SelectItem key={d} value={d}>{d}</SelectItem>)}</SelectContent></Select>
              </div>
              <div>
                <Label htmlFor="partner-marital">Preferred Marital Status</Label>
                <Select value={prefMarital} onValueChange={setPrefMarital}><SelectTrigger id="partner-marital" className="mt-1.5"><SelectValue placeholder="Any" /></SelectTrigger><SelectContent>{optionsIncludingCurrent(MARITAL_STATUS, prefMarital).map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
              </div>
              <div>
                <Label htmlFor="partner-manglik">Manglik Preference</Label>
                <Select value={prefManglik} onValueChange={setPrefManglik}><SelectTrigger id="partner-manglik" className="mt-1.5"><SelectValue placeholder="Any" /></SelectTrigger><SelectContent>{optionsIncludingCurrent([...MANGLIK, "Doesn't Matter"], prefManglik).map(m => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent></Select>
              </div>
              <div>
                <Label htmlFor="partner-education">Preferred Education</Label>
                <Select value={prefEducation} onValueChange={setPrefEducation}><SelectTrigger id="partner-education" className="mt-1.5"><SelectValue placeholder="Any" /></SelectTrigger><SelectContent>{optionsIncludingCurrent(EDUCATION_LEVELS, prefEducation).map(e => <SelectItem key={e} value={e}>{e}</SelectItem>)}</SelectContent></Select>
              </div>
              <div>
                <Label htmlFor="partner-occupation">Occupation</Label>
                <Input id="partner-occupation" placeholder="e.g., Business, Professional" value={prefOccupation} onChange={(e) => setPrefOccupation(e.target.value)} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="partner-gender">Preferred Gender</Label>
                <Input id="partner-gender" value={prefGender} onChange={(e) => setPrefGender(e.target.value)} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="partner-citizenship">Preferred Citizenship</Label>
                <Input id="partner-citizenship" value={prefCitizenship} onChange={(e) => setPrefCitizenship(e.target.value)} className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="partner-location">Preferred Location</Label>
                <Input id="partner-location" value={prefLocation} onChange={(e) => setPrefLocation(e.target.value)} className="mt-1.5" />
              </div>
            </div>
            <div className="mt-4">
              <Label htmlFor="partner-other-aspects">Other Partner Preferences / Notes</Label>
              <Textarea
                id="partner-other-aspects"
                placeholder="Describe values, background, or other qualities you are looking for..."
                value={partnerOtherAspects}
                onChange={(e) => setPartnerOtherAspects(e.target.value)}
                className="mt-1.5 min-h-[80px]"
                maxLength={1000}
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Nav buttons */}
      <div className="flex justify-between pt-2">
        <Button variant="outline" disabled={step === 0} onClick={() => setStep(step - 1)}>Back</Button>
        <div className="flex gap-2">
          {step < FORM_STEPS.length - 1 ? (
            <Button className="gradient-hero text-primary-foreground" onClick={() => setStep(step + 1)}>
              Next <ChevronRight className="w-4 h-4" />
            </Button>
          ) : (
            <Button className="gradient-hero text-primary-foreground" onClick={save} disabled={saving}>
              {saving ? "Saving..." : isEdit ? "Update Profile" : "Create Profile"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

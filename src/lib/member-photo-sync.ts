import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  buildUpdatedMatrimonialPhotos,
  removeMatrimonialGalleryPhoto,
} from "@/lib/member-photo";

export function invalidatePhotoRelatedQueries(queryClient: QueryClient) {
  const keys = [
    "member",
    "my-matrimonial",
    "my-mat-profile",
    "matrimonial-profiles",
    "matrimonial-profile-detail",
    "public-matrimonial",
    "home-latest-matrimonial-blocks",
    "member-profile",
    "directory",
    "admin-matrimonial-profiles",
  ];
  for (const key of keys) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export async function syncMemberPhotoEverywhere({
  memberId,
  newPhotoUrl,
  previousPhotoUrl,
  matrimonialProfileId,
  existingPhotos,
  queryClient,
}: {
  memberId: string;
  newPhotoUrl: string;
  previousPhotoUrl?: string | null;
  matrimonialProfileId?: string | null;
  existingPhotos?: readonly (string | null | undefined)[] | null;
  queryClient?: QueryClient;
}): Promise<void> {
  if (!memberId) throw new Error("Member record is required to update photo.");

  const { error: memberError } = await supabase
    .from("members")
    .update({ photo_url: newPhotoUrl })
    .eq("id", memberId);
  if (memberError) throw memberError;

  let targetProfileId = matrimonialProfileId ?? null;
  let currentPhotos = existingPhotos ?? null;

  if (!targetProfileId) {
    const { data: activeProfile } = await supabase
      .from("matrimonial_profiles")
      .select("id, photos")
      .eq("member_id", memberId)
      .eq("is_deleted", false)
      .maybeSingle();
    if (activeProfile) {
      targetProfileId = activeProfile.id;
      currentPhotos = activeProfile.photos;
    }
  }

  if (targetProfileId) {
    const nextPhotos = buildUpdatedMatrimonialPhotos(
      newPhotoUrl,
      currentPhotos,
      previousPhotoUrl,
    );
    const { error: matError } = await supabase
      .from("matrimonial_profiles")
      .update({ photos: nextPhotos })
      .eq("id", targetProfileId);
    if (matError) throw matError;
  }

  if (queryClient) {
    invalidatePhotoRelatedQueries(queryClient);
  }
}

export async function removeMemberMatrimonialGalleryPhoto({
  profileId,
  photoUrlToRemove,
  existingPhotos,
  queryClient,
}: {
  profileId: string;
  photoUrlToRemove: string;
  existingPhotos?: readonly (string | null | undefined)[] | null;
  queryClient?: QueryClient;
}): Promise<string[]> {
  const nextPhotos = removeMatrimonialGalleryPhoto(photoUrlToRemove, existingPhotos);
  const { error } = await supabase
    .from("matrimonial_profiles")
    .update({ photos: nextPhotos })
    .eq("id", profileId);
  if (error) throw error;

  if (queryClient) {
    invalidatePhotoRelatedQueries(queryClient);
  }
  return nextPhotos;
}

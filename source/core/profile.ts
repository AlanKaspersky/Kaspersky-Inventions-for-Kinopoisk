import type { ProfileReference } from "./ratings-route.ts";
import type { Settings } from "./settings.ts";

export type PageProfile =
    | { kind: "hidden" }
    | { kind: "unresolved"; alias: string }
    | { kind: "resolved"; profileId: string };

export async function resolvePageProfile(
    reference: ProfileReference, settings: Settings, observedProfileId?: string, requireVisible = true,
): Promise<PageProfile> {
    if (requireVisible && !(await settings.isPanelVisible())) return { kind: "hidden" };
    const profileId = reference.kind === "id" ? reference.value : observedProfileId;
    if (profileId) {
        await settings.registerProfile(profileId);
        return { kind: "resolved", profileId };
    }

    const binding = await settings.readBinding(reference.value);
    return binding
        ? { kind: "resolved", profileId: binding.profileId }
        : { kind: "unresolved", alias: reference.value };
}

// Call only after Supabase Auth has accepted the same token and confirmed the owner ID.
export function hasOwnerAal2Claim(token: string): boolean {
    const segments = token.split(".");
    if (segments.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(segments[1])) return false;
    try {
        const payload = atob(segments[1].replaceAll("-", "+").replaceAll("_", "/"));
        return JSON.parse(payload)?.aal === "aal2";
    } catch {
        return false;
    }
}

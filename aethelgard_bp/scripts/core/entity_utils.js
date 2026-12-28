export function isEntityValid(entity) {
    try {
        return !!entity && (typeof entity.isValid === "function" ? entity.isValid() : entity.isValid !== false);
    } catch {
        return false;
    }
}

export function removeEntitySafe(entity) {
    if (!entity) return;
    try {
        entity.remove();
    } catch {
        try {
            entity.triggerEvent("aethelgard:despawn");
        } catch {}
    }
}

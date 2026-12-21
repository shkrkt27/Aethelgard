// Shared by the caster and the astral echoes. Never replace solid blocks,
// liquids or the temporary barrier used by Solar Beam.
export function igniteFireSafe(dimension, location) {
    try {
        const point = { x: Math.floor(location.x), y: Math.floor(location.y), z: Math.floor(location.z) };
        const block = dimension.getBlock(point);
        if (!block || block.isLiquid || block.typeId === "minecraft:barrier") return false;
        if (block.typeId === "minecraft:fire" || block.typeId === "minecraft:soul_fire") return true;
        if (block.isAir) {
            const below = dimension.getBlock({ x: point.x, y: point.y - 1, z: point.z });
            if (!below || below.isAir || below.isLiquid || below.typeId === "minecraft:barrier") return false;
            block.setType("minecraft:fire");
            return true;
        }
        const above = dimension.getBlock({ x: point.x, y: point.y + 1, z: point.z });
        if (above?.isAir) {
            above.setType("minecraft:fire");
            return true;
        }
    } catch (e) {}
    return false;
}

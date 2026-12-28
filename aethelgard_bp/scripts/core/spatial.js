export function normalizeYaw(angle) {
    if (!Number.isFinite(angle)) return 0;
    const wrapped = ((((angle + 180) % 360) + 360) % 360) - 180;
    return Math.max(-180, Math.min(180, wrapped));
}

export function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function forwardFromRotation(rot) {
    const pitch = (rot.x || 0) * (Math.PI / 180);
    const yaw = (rot.y || 0) * (Math.PI / 180);
    const cosPitch = Math.cos(pitch);
    return {
        x: -Math.sin(yaw) * cosPitch,
        y: -Math.sin(pitch),
        z: Math.cos(yaw) * cosPitch
    };
}

export function normalizeVec(v) {
    const len = Math.hypot(v.x, v.y, v.z);
    if (len < 1e-6) return { x: 0, y: 0, z: 1 };
    return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function getUpVector(dir, right) {
    return normalizeVec({
        x: right.y * dir.z - right.z * dir.y,
        y: right.z * dir.x - right.x * dir.z,
        z: right.x * dir.y - right.y * dir.x
    });
}

export function computeVoxelExitDist(pos, dir, blockLoc) {
    let tExit = Infinity;
    if (dir.x > 1e-6) tExit = Math.min(tExit, (blockLoc.x + 1 - pos.x) / dir.x);
    else if (dir.x < -1e-6) tExit = Math.min(tExit, (blockLoc.x - pos.x) / dir.x);
    if (dir.y > 1e-6) tExit = Math.min(tExit, (blockLoc.y + 1 - pos.y) / dir.y);
    else if (dir.y < -1e-6) tExit = Math.min(tExit, (blockLoc.y - pos.y) / dir.y);
    if (dir.z > 1e-6) tExit = Math.min(tExit, (blockLoc.z + 1 - pos.z) / dir.z);
    else if (dir.z < -1e-6) tExit = Math.min(tExit, (blockLoc.z - pos.z) / dir.z);
    return Number.isFinite(tExit) ? Math.max(0, tExit) : 0;
}

export function intersectRayAabb(start, dir, maxDist, minX, maxX, minY, maxY, minZ, maxZ) {
    let tMin = 0;
    let tMax = maxDist;
    // Three slab tests without allocating per-axis tuples for each entity.
    for (let axis = 0; axis < 3; axis++) {
        const o = axis === 0 ? start.x : axis === 1 ? start.y : start.z;
        const d = axis === 0 ? dir.x : axis === 1 ? dir.y : dir.z;
        const lo = axis === 0 ? minX : axis === 1 ? minY : minZ;
        const hi = axis === 0 ? maxX : axis === 1 ? maxY : maxZ;
        if (Math.abs(d) < 1e-8) {
            if (o < lo || o > hi) return -1;
        } else {
            let t1 = (lo - o) / d;
            let t2 = (hi - o) / d;
            if (t1 > t2) {
                const tmp = t1;
                t1 = t2;
                t2 = tmp;
            }
            if (t1 > tMin) tMin = t1;
            if (t2 < tMax) tMax = t2;
            if (tMin > tMax) return -1;
        }
    }
    return tMin;
}

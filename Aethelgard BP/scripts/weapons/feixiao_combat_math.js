// Pure combat math, damage constants, and combo choreography definitions for Feixiao's Tempest Gale Gunblades.
// Kept free of @minecraft/server imports so every formula and edge case can be directly unit-tested.

export const FEIXIAO_GUNBLADES = "aethelgard:feixiao_gunblades";
export const FEIXIAO_FX_ID = "aethelgard:feixiao_combo_fx";

// Minecraft Bedrock Edition Netherite Sword + Sharpness V exact damage math:
//   Base Netherite Sword = 9.0 (1 fist + 8 weapon in Bedrock; matches susano_sword.js NETHERITE_HIT = 9)
//   Bedrock Sharpness V  = 5 * 1.25 = 6.25
//   Non-Crit Hit         = 9.0 + 6.25 = 15.25
//   Crit Hit (1.5x base) = (9.0 * 1.5) + 6.25 = 19.75
export const NETHERITE_SWORD_BASE_DAMAGE = 9;
export const BEDROCK_SHARPNESS_V_BONUS = 5 * 1.25;
export const FEIXIAO_MELEE_DAMAGE = NETHERITE_SWORD_BASE_DAMAGE + BEDROCK_SHARPNESS_V_BONUS; // 15.25
export const FEIXIAO_FINISHER_CRIT_DAMAGE = NETHERITE_SWORD_BASE_DAMAGE * 1.5 + BEDROCK_SHARPNESS_V_BONUS; // 19.75
export const BEDROCK_HURT_TIME_TICKS = 10;

export const FEIXIAO_MELEE_RANGE = 4.2;
export const FEIXIAO_MELEE_MIN_DOT = 0.22;
export const FEIXIAO_MELEE_CLOSE_RADIUS = 1.35;
export const FEIXIAO_MELEE_HEIGHT_TOLERANCE = 2.6;

export const FEIXIAO_SHOT_MAX_RANGE = 10.0;
export const FEIXIAO_SHOT_BASE_HIT_RADIUS = 0.68;

// 4-Hit Basic Attack Combo Stages (20 ticks = 1.00s):
//   Stage 0 (Hit 1): Right gunblade cross-slash -> 15.25 non-crit melee
//   Stage 1 (Hit 2): Left gunblade cross-slash  -> 15.25 non-crit melee, ends with left arm crossed
//   Stage 2 (Hit 3): Left rising uppercut from crossed pose -> 15.25 non-crit melee + upward lift
//   Stage 3 (Hit 4): Left blade tucked pointing down + Right gunblade aimed piercing shot w/ heavy recoil & nozzle fire -> 19.75 crit piercing, 10-block ray
// Timing guarantee: every buffered stage-to-stage impact gap is >= 11 ticks (> Bedrock's 10-tick hurt_time i-frame),
// while remaining inside each animation's 0.24s..0.72s follow-through hold pose for seamless visual continuity.
export const FEIXIAO_COMBO_STAGES = Object.freeze([
    Object.freeze({
        strike: 1,
        name: "Right Cross Slash",
        kind: "melee",
        tpAnim: "animation.aethelgard.feixiao.attack1",
        fpAnim: "animation.aethelgard.feixiao_view.attack1",
        hitTick: 4,
        open: 11,
        close: 19,
        restart: 21,
        poseTicks: 21,
        lifetime: 26,
        bufferFrom: 2,
        damage: FEIXIAO_MELEE_DAMAGE,
        knockbackHoriz: 0.36,
        knockbackVert: 0.14,
        swingSound: "aethelgard.susano.swing_open",
        swingPitch: 1.18,
        shake: "0.08 0.14 positional"
    }),
    Object.freeze({
        strike: 2,
        name: "Left Cross Slash",
        kind: "melee",
        tpAnim: "animation.aethelgard.feixiao.attack2",
        fpAnim: "animation.aethelgard.feixiao_view.attack2",
        hitTick: 4,
        open: 11,
        close: 20,
        restart: 22,
        poseTicks: 22,
        lifetime: 27,
        bufferFrom: 2,
        damage: FEIXIAO_MELEE_DAMAGE,
        knockbackHoriz: 0.36,
        knockbackVert: 0.14,
        swingSound: "aethelgard.susano.swing_return",
        swingPitch: 1.24,
        shake: "0.08 0.14 positional"
    }),
    Object.freeze({
        strike: 3,
        name: "Left Rising Uppercut",
        kind: "melee",
        tpAnim: "animation.aethelgard.feixiao.attack3",
        fpAnim: "animation.aethelgard.feixiao_view.attack3",
        hitTick: 4,
        open: 10,
        close: 20,
        restart: 22,
        poseTicks: 23,
        lifetime: 28,
        bufferFrom: 2,
        damage: FEIXIAO_MELEE_DAMAGE,
        knockbackHoriz: 0.28,
        knockbackVert: 0.44,
        swingSound: "aethelgard.susano.swing_open",
        swingPitch: 1.40,
        shake: "0.12 0.18 positional"
    }),
    Object.freeze({
        strike: 4,
        name: "Gale Piercing Shot",
        kind: "piercing_shot",
        tpAnim: "animation.aethelgard.feixiao.attack4",
        fpAnim: "animation.aethelgard.feixiao_view.attack4",
        aimLockTick: 1,
        hitTick: 5,
        open: undefined,
        close: undefined,
        restart: 18,
        poseTicks: 27,
        lifetime: 30,
        bufferFrom: undefined,
        damage: FEIXIAO_FINISHER_CRIT_DAMAGE,
        range: FEIXIAO_SHOT_MAX_RANGE,
        knockbackHoriz: 0.72,
        knockbackVert: 0.20,
        shakeRot: "0.34 0.30 rotational",
        shakePos: "0.18 0.22 positional"
    })
]);

export function normalizeVec3(v) {
    if (!v || !Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.z)) {
        return { x: 0, y: 0, z: 1 };
    }
    const len = Math.hypot(v.x, v.y, v.z);
    if (len < 1e-6) return { x: 0, y: 0, z: 1 };
    return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function computeCameraBasis(viewDir, yawDeg = undefined) {
    const fwd = normalizeVec3(viewDir);
    const flat = Math.hypot(fwd.x, fwd.z);
    let right;
    if (flat < 1e-3) {
        if (Number.isFinite(yawDeg)) {
            const rad = yawDeg * (Math.PI / 180);
            right = { x: -Math.cos(rad), y: 0, z: -Math.sin(rad) };
        } else {
            right = { x: 1, y: 0, z: 0 };
        }
    } else {
        // Bedrock forward = (-sin(yaw), 0, cos(yaw)) -> right = (-cos(yaw), 0, -sin(yaw)) = (-fwd.z, 0, fwd.x) / flat
        right = { x: -fwd.z / flat, y: 0, z: fwd.x / flat };
    }
    const up = normalizeVec3({
        x: right.y * fwd.z - right.z * fwd.y,
        y: right.z * fwd.x - right.x * fwd.z,
        z: right.x * fwd.y - right.y * fwd.x
    });
    return { fwd, right, up };
}

/**
 * Computes the world-space nozzle position of the right gunblade during Hit 4's aimed shot,
 * accurately aligned to both yaw AND pitch (so muzzle fire stays glued to the barrel even when aiming up/down).
 * Optional maxForwardDist clamps the muzzle in front of a nearby wall so flames never clip into blocks.
 */
export function computeRightNozzlePosition(headLoc, viewDir, yawDeg = undefined, maxForwardDist = 1.50) {
    const { fwd, right, up } = computeCameraBasis(viewDir, yawDeg);
    const fwdDist = Number.isFinite(maxForwardDist) ? Math.max(0.08, Math.min(1.50, maxForwardDist)) : 1.50;
    const scale = fwdDist / 1.50;
    const rightOff = 0.30 * scale;
    const upOff = -0.24;
    return {
        x: headLoc.x + fwd.x * fwdDist + right.x * rightOff + up.x * upOff,
        y: headLoc.y + fwd.y * fwdDist + right.y * rightOff + up.y * upOff,
        z: headLoc.z + fwd.z * fwdDist + right.z * rightOff + up.z * upOff
    };
}

/**
 * Computes ray exit distance out of the current integer voxel [blockLoc, blockLoc + 1],
 * used to step cleanly past invisible helper blocks (e.g. aethelgard:susano_light) during raycasts.
 */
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

/**
 * Tests whether a target position falls inside the player's melee slash arc for Hits 1-3.
 */
export function isTargetInMeleeArc(attackerLoc, yawDeg, targetLoc, {
    range = FEIXIAO_MELEE_RANGE,
    minDot = FEIXIAO_MELEE_MIN_DOT,
    closeRadius = FEIXIAO_MELEE_CLOSE_RADIUS,
    heightTolerance = FEIXIAO_MELEE_HEIGHT_TOLERANCE
} = {}) {
    if (!attackerLoc || !targetLoc || !Number.isFinite(yawDeg)) return false;
    const dx = targetLoc.x - attackerLoc.x;
    const dy = targetLoc.y - attackerLoc.y;
    const dz = targetLoc.z - attackerLoc.z;
    if (Math.abs(dy) > heightTolerance) return false;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > range) return false;
    if (horizDist <= closeRadius) return true;
    const rad = yawDeg * (Math.PI / 180);
    const fx = -Math.sin(rad);
    const fz = Math.cos(rad);
    const dot = (dx * fx + dz * fz) / horizDist;
    return dot >= minDot;
}

/**
 * Tests whether a target's vertical capsule [targetLoc.y + 0.05, targetLoc.y + targetHeight]
 * intersects the finite 10-block piercing shot ray [origin, origin + dir * maxDist].
 * Returns { hit: boolean, t: number, distSq: number, hitPoint: {x,y,z} }.
 */
export function intersectPiercingRayWithEntity(origin, viewDir, maxDist, targetLoc, {
    radius = FEIXIAO_SHOT_BASE_HIT_RADIUS,
    height = 1.8
} = {}) {
    if (!origin || !viewDir || !targetLoc || !(maxDist > 0)) {
        return { hit: false, t: Infinity, distSq: Infinity, hitPoint: null, centerAlong: -Infinity };
    }
    const dir = normalizeVec3(viewDir);
    const r = Math.max(0.1, radius);
    const h = Math.max(0.4, height);

    // Analytical closest-point on finite ray P(t) = origin + t*dir (t in [0, maxDist])
    // to the entity vertical axis segment Q(y) = (targetLoc.x, y, targetLoc.z), y in [yMin, yMax].
    const yMin = targetLoc.y + 0.05;
    const yMax = targetLoc.y + h;

    const cx = targetLoc.x - origin.x;
    const cyMid = (yMin + yMax) * 0.5 - origin.y;
    const cz = targetLoc.z - origin.z;
    const centerAlong = cx * dir.x + cyMid * dir.y + cz * dir.z;

    const horizDirSq = dir.x * dir.x + dir.z * dir.z;
    const candidates = [0, maxDist];
    if (horizDirSq > 1e-8) {
        candidates.push((cx * dir.x + cz * dir.z) / horizDirSq);
    }
    candidates.push(centerAlong);
    if (Math.abs(dir.y) > 1e-6) {
        candidates.push((yMin - origin.y) / dir.y);
        candidates.push((yMax - origin.y) / dir.y);
    }
    candidates.push(cx * dir.x + (yMin - origin.y) * dir.y + cz * dir.z);
    candidates.push(cx * dir.x + (yMax - origin.y) * dir.y + cz * dir.z);

    let bestDistSq = Infinity;
    let bestT = Infinity;
    let bestPoint = null;

    for (const rawT of candidates) {
        if (!Number.isFinite(rawT)) continue;
        const t = Math.max(0, Math.min(maxDist, rawT));
        const px = origin.x + dir.x * t;
        const py = origin.y + dir.y * t;
        const pz = origin.z + dir.z * t;
        const qy = Math.max(yMin, Math.min(yMax, py));
        const dSq = (px - targetLoc.x) ** 2 + (py - qy) ** 2 + (pz - targetLoc.z) ** 2;
        if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestT = t;
            bestPoint = { x: px, y: py, z: pz };
        }
    }

    // Never hit targets standing strictly behind the player's head when shooting forward.
    if (bestT <= 1e-6) {
        const qy0 = Math.max(yMin, Math.min(yMax, origin.y));
        const alongOrigin = cx * dir.x + (qy0 - origin.y) * dir.y + cz * dir.z;
        if (alongOrigin < -0.15) {
            return { hit: false, t: Infinity, distSq: Infinity, hitPoint: null, centerAlong };
        }
    }

    return {
        hit: bestDistSq <= r * r,
        t: bestT,
        distSq: bestDistSq,
        hitPoint: bestPoint,
        centerAlong
    };
}

/**
 * Pure combo transition resolver for deterministic testing of click timing, debounce, buffering, and restarts.
 * Returns { action: "play" | "buffer" | "ignore", nextIndex?: number }.
 */
export function resolveComboClick(comboState, currentTick, stages = FEIXIAO_COMBO_STAGES) {
    if (!comboState) {
        return { action: "play", nextIndex: 0 };
    }
    // Debounce simultaneous swing + startBreakingBlock events from one physical click
    if (currentTick - comboState.lastInput <= 1) {
        return { action: "ignore" };
    }
    const stage = stages[comboState.index];
    if (!stage) {
        return { action: "play", nextIndex: 0 };
    }
    const elapsed = currentTick - comboState.start;
    if (elapsed >= stage.restart) {
        return { action: "play", nextIndex: 0 };
    }
    if (stage.open === undefined || elapsed > stage.close) {
        return { action: "ignore" };
    }
    if (elapsed >= stage.open) {
        return { action: "play", nextIndex: comboState.index + 1 };
    }
    if (stage.bufferFrom !== undefined && elapsed >= stage.bufferFrom) {
        return { action: "buffer", nextIndex: comboState.index + 1 };
    }
    return { action: "ignore" };
}

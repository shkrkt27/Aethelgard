import { FIRE_CHARGE_ENTITY_ID } from "../core/helper_entities.js";
import { normalizeYaw, normalizeVec, getUpVector, computeVoxelExitDist, intersectRayAabb } from "../core/spatial.js";
import { isEntityValid, removeEntitySafe } from "../core/entity_utils.js";
import { EntityDamageCause, MolangVariableMap, world } from "@minecraft/server";
import { SPELL_COST } from "../core/mana.js";
import { notifyInsufficientMana, SKILL_NAMES } from "../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../core/spell_audio.js";
import { SUSANO_LIGHT } from "../core/susano_light.js";

// ========================================================
// CONFIG TERPUSAT FIRE CHARGE (MUDAH DISETEL)
// ========================================================
export const FIRE_CHARGE_CONFIG = Object.freeze({
    // Diameter inti proyektil 3D dalam blok (default ~0.40 blok; rentang disarankan 0.35 - 0.50)
    PROJECTILE_SCALE: 0.4,
    // Kepadatan partikel: "Low" | "Balanced" | "Rich"
    PARTICLE_DENSITY: "Balanced",
    // Kekuatan micro camera shake 1st-person saat rilis (0.0 = mati, 0.03 - 0.06 = tactile feedback halus)
    MICRO_SHAKE_STRENGTH: 0.04,
    MICRO_SHAKE_DURATION: 0.1,

    // Parameter gameplay dan performa
    MANA_COST: SPELL_COST.fireCharge,
    DAMAGE: 5,
    BURN_SECONDS: 5,
    SPEED_BLOCKS_PER_TICK: 2.0,
    MAX_DISTANCE: 200,
    MAX_FLIGHT_TICKS: 120,
    ARM_HOLD_MS: 500, // Durasi tahan pose tangan asli sebelum turun (basic_attack_end 0.2s)
    HIT_RADIUS: 0.65,
    AIM_CONVERGE_DISTANCE: 48,
    MAX_ACTIVE_PROJECTILES: 28,
    PARTICLE_VIEW_DISTANCE: 72,
    IMPACT_PARTICLE_VIEW_DISTANCE: 88,
    FLIGHT_AUDIO_INTERVAL_TICKS: 5
});

const DENSITY_PRESETS = Object.freeze({
    low: Object.freeze({
        id: 0,
        muzzleSparks: 4,
        trailStep: 1,
        trailFlames: 1,
        trailEmberChance: 0.35,
        trailSmokeChance: 0.25,
        impactBurst: 6,
        impactEmbers: 8,
        impactSmoke: 3
    }),
    balanced: Object.freeze({
        id: 1,
        muzzleSparks: 7,
        trailStep: 1,
        trailFlames: 2,
        trailEmberChance: 0.68,
        trailSmokeChance: 0.45,
        impactBurst: 10,
        impactEmbers: 14,
        impactSmoke: 5
    }),
    rich: Object.freeze({
        id: 2,
        muzzleSparks: 10,
        trailStep: 1,
        trailFlames: 3,
        trailEmberChance: 1.0,
        trailSmokeChance: 0.68,
        impactBurst: 15,
        impactEmbers: 20,
        impactSmoke: 7
    })
});

const FX = Object.freeze({
    ignition: "aethelgard:fire_charge_ignition",
    muzzleSparks: "aethelgard:fire_charge_muzzle_sparks",
    trailFlame: "aethelgard:fire_charge_trail_flame",
    trailEmber: "aethelgard:fire_charge_trail_ember",
    trailSmoke: "aethelgard:fire_charge_trail_smoke",
    impactBurst: "aethelgard:fire_charge_impact_burst",
    impactEmbers: "aethelgard:fire_charge_impact_embers",
    impactSmoke: "aethelgard:fire_charge_impact_smoke"
});

const SFX = Object.freeze({
    launch: "aethelgard.fire_charge.launch",
    flight: "aethelgard.fire_charge.flight",
    impact: "aethelgard.fire_charge.impact"
});

const BASIC_ATTACK_ANIM = "animation.megumin.basic_attack";
const BASIC_ATTACK_END_ANIM = "animation.megumin.basic_attack_end";

const IGNORED_TYPES = new Set([
    "minecraft:item",
    "minecraft:xp_orb",
    "minecraft:armor_stand",
    "minecraft:lightning_bolt",
    "minecraft:area_effect_cloud",
    FIRE_CHARGE_ENTITY_ID
]);

const ENTITY_HIT_RADII = Object.freeze({
    "minecraft:ender_dragon": 2.4,
    "minecraft:wither": 1.25,
    "minecraft:ghast": 1.9,
    "minecraft:ravager": 1.25,
    "minecraft:warden": 1.0,
    "minecraft:iron_golem": 0.95,
    "minecraft:spider": 0.85,
    "minecraft:cave_spider": 0.65,
    "minecraft:slime": 0.95,
    "minecraft:magma_cube": 0.95
});

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function clampPitch(angle) {
    if (!Number.isFinite(angle)) return 0;
    return clamp(angle, -90, 90);
}

function rotationFromVector(v) {
    const horiz = Math.hypot(v.x, v.z);
    return {
        x: clampPitch(-Math.atan2(v.y, horiz) * (180 / Math.PI)),
        y: normalizeYaw(-Math.atan2(v.x, v.z) * (180 / Math.PI))
    };
}

function getRightVector(dir, yawDeg = undefined) {
    const horiz = Math.hypot(dir.x, dir.z);
    if (horiz > 1e-4) {
        return { x: -dir.z / horiz, y: 0, z: dir.x / horiz };
    }
    const yawRad = (Number.isFinite(yawDeg) ? yawDeg : 0) * (Math.PI / 180);
    return { x: -Math.cos(yawRad), y: 0, z: -Math.sin(yawRad) };
}

function getParticleDensityProfile(density = FIRE_CHARGE_CONFIG.PARTICLE_DENSITY) {
    const key = String(density ?? "balanced")
        .trim()
        .toLowerCase();
    return DENSITY_PRESETS[key] ?? DENSITY_PRESETS.balanced;
}

function getConfiguredProjectileScale() {
    const raw = Number(FIRE_CHARGE_CONFIG.PROJECTILE_SCALE);
    return Number.isFinite(raw) ? clamp(raw, 0.15, 1.2) : 0.4;
}

const particleDensity = getParticleDensityProfile();
const projectileScale = getConfiguredProjectileScale();

function hasNearbyPlayer(players, dimensionId, location, maxDist) {
    const maxDistSq = maxDist * maxDist;
    for (const player of players) {
        try {
            if (!isEntityValid(player) || player.dimension.id !== dimensionId) continue;
            const p = player.location;
            const dx = p.x - location.x;
            const dy = p.y - location.y;
            const dz = p.z - location.z;
            if (dx * dx + dy * dy + dz * dz <= maxDistSq) return true;
        } catch {}
    }
    return false;
}

function buildMolangVars(configure) {
    try {
        const vars = new MolangVariableMap();
        configure(vars);
        return vars;
    } catch {
        return undefined;
    }
}

function getEntityHitRadius(ent, height) {
    const known = ENTITY_HIT_RADII[ent.typeId];
    if (known !== undefined) return known;
    return Math.max(FIRE_CHARGE_CONFIG.HIT_RADIUS, Math.min(1.2, height * 0.34));
}

export function createFireCharge({
    world: mcWorld = world,
    manaPool,
    activeCasting,
    isHelperEntity,
    spawnParticleSafe,
    igniteFireSafe,
    applySkillMeleeHit
}) {
    const playerArmState = new Map(); // playerId -> timestamp ms before returning rightArm to rest
    const activeProjectiles = [];

    function isValidTargetEntity(entity, ownerId) {
        if (!isEntityValid(entity) || entity.id === ownerId) return false;
        if (IGNORED_TYPES.has(entity.typeId) || isHelperEntity(entity)) return false;
        try {
            if (entity.typeId === "minecraft:player") {
                const mode = String(entity.getGameMode?.() ?? "").toLowerCase();
                if (mode === "spectator" || mode === "creative") return false;
            }
            const familyComp = entity.getComponent("minecraft:type_family");
            if (
                familyComp?.hasTypeFamily("inanimate") ||
                familyComp?.hasTypeFamily("projectile") ||
                familyComp?.hasTypeFamily("damage") ||
                familyComp?.hasTypeFamily("npc")
            ) {
                return false;
            }
            const health = entity.getComponent("minecraft:health");
            if (health) {
                if (health.currentValue <= 0) return false;
            } else if (entity.typeId !== "minecraft:ender_crystal") {
                return false;
            }
        } catch {
            return false;
        }
        return true;
    }

    function computeMuzzleLocation(player) {
        const head = player.getHeadLocation();
        const dir = normalizeVec(player.getViewDirection());
        const right = getRightVector(dir, player.getRotation?.()?.y);
        const up = getUpVector(dir, right);
        const fwdOff = 0.62;
        const rightOff = 0.24;
        const upOff = -0.14;
        return {
            loc: {
                x: head.x + dir.x * fwdOff + right.x * rightOff + up.x * upOff,
                y: head.y + dir.y * fwdOff + right.y * rightOff + up.y * upOff,
                z: head.z + dir.z * fwdOff + right.z * rightOff + up.z * upOff
            },
            head,
            dir
        };
    }

    function computeWallSafeMuzzle(dim, head, desired, viewDir) {
        try {
            const vec = { x: desired.x - head.x, y: desired.y - head.y, z: desired.z - head.z };
            const dist = Math.hypot(vec.x, vec.y, vec.z);
            if (dist > 0.05) {
                const mDir = { x: vec.x / dist, y: vec.y / dist, z: vec.z / dist };
                const wall = findBlockHitAlongSegment(dim, head, mDir, dist + 0.16);
                if (wall) {
                    const safeDist = Math.max(0.05, Math.min(0.18, wall.dist - 0.12));
                    return {
                        x: head.x + viewDir.x * safeDist,
                        y: head.y + viewDir.y * safeDist - 0.04,
                        z: head.z + viewDir.z * safeDist
                    };
                }
            }
        } catch {}
        return desired;
    }

    function computeAimConvergencePoint(dim, head, viewDir) {
        const hit = findBlockHitAlongSegment(dim, head, viewDir, FIRE_CHARGE_CONFIG.AIM_CONVERGE_DISTANCE);
        if (hit && hit.dist >= 1.8) return hit.point;
        return {
            x: head.x + viewDir.x * FIRE_CHARGE_CONFIG.AIM_CONVERGE_DISTANCE,
            y: head.y + viewDir.y * FIRE_CHARGE_CONFIG.AIM_CONVERGE_DISTANCE,
            z: head.z + viewDir.z * FIRE_CHARGE_CONFIG.AIM_CONVERGE_DISTANCE
        };
    }

    function findBlockHitAlongSegment(dim, origin, dir, maxDist) {
        let traveled = 0;
        let cursor = origin;
        for (let attempt = 0; attempt < 8; attempt++) {
            const remaining = maxDist - traveled;
            if (remaining <= 0.001) return null;
            try {
                const ray = dim.getBlockFromRay(cursor, dir, {
                    maxDistance: remaining,
                    includePassableBlocks: false,
                    includeLiquidBlocks: false
                });
                if (!ray || !ray.block || ray.block.isAir || ray.block.isLiquid) return null;
                const bLoc = ray.block.location;
                const point = {
                    x: bLoc.x + ray.faceLocation.x,
                    y: bLoc.y + ray.faceLocation.y,
                    z: bLoc.z + ray.faceLocation.z
                };
                const stepDist = Math.hypot(point.x - cursor.x, point.y - cursor.y, point.z - cursor.z);
                if (ray.block.typeId === SUSANO_LIGHT) {
                    const exitDist = computeVoxelExitDist(cursor, dir, bLoc);
                    if (traveled + exitDist > maxDist) return null;
                    const advance = Math.min(remaining, Math.max(0.005, exitDist + 0.005));
                    const exitPoint = {
                        x: cursor.x + dir.x * exitDist,
                        y: cursor.y + dir.y * exitDist,
                        z: cursor.z + dir.z * exitDist
                    };
                    const baseDist = traveled;
                    traveled += advance;
                    cursor = {
                        x: cursor.x + dir.x * advance,
                        y: cursor.y + dir.y * advance,
                        z: cursor.z + dir.z * advance
                    };
                    try {
                        const nextBlock = dim.getBlock(cursor);
                        if (nextBlock && !nextBlock.isAir && !nextBlock.isLiquid && nextBlock.typeId !== SUSANO_LIGHT) {
                            return {
                                block: nextBlock,
                                point: exitPoint,
                                dist: baseDist + exitDist
                            };
                        }
                    } catch {}
                    continue;
                }
                return {
                    block: ray.block,
                    point,
                    dist: traveled + stepDist
                };
            } catch {
                return null;
            }
        }
        return null;
    }

    function findFirstEntityHitAlongSegment(dim, start, dir, maxDist, ownerId) {
        const mid = {
            x: start.x + dir.x * (maxDist * 0.5),
            y: start.y + dir.y * (maxDist * 0.5),
            z: start.z + dir.z * (maxDist * 0.5)
        };
        let candidates;
        try {
            candidates = dim.getEntities({ location: mid, maxDistance: maxDist * 0.5 + 3.2 });
        } catch {
            return null;
        }

        let bestHit = null;
        let bestT = maxDist + 1;
        for (const ent of candidates) {
            if (!isValidTargetEntity(ent, ownerId)) continue;
            try {
                const feet = ent.location;
                const head = ent.getHeadLocation();
                const minY = feet.y - 0.14;
                const maxY = Math.max(head.y + 0.36, feet.y + 1.05);
                const radius = getEntityHitRadius(ent, maxY - feet.y);

                const tEnter = intersectRayAabb(
                    start,
                    dir,
                    maxDist,
                    feet.x - radius,
                    feet.x + radius,
                    minY,
                    maxY,
                    feet.z - radius,
                    feet.z + radius
                );
                if (tEnter >= 0 && tEnter < bestT) {
                    if (tEnter === 0) {
                        const centerY = (minY + maxY) * 0.5;
                        const along =
                            (feet.x - start.x) * dir.x + (centerY - start.y) * dir.y + (feet.z - start.z) * dir.z;
                        if (along < -0.15) continue;
                    }
                    bestT = tEnter;
                    bestHit = {
                        entity: ent,
                        point: {
                            x: start.x + dir.x * tEnter,
                            y: start.y + dir.y * tEnter,
                            z: start.z + dir.z * tEnter
                        },
                        dist: tEnter
                    };
                }
            } catch {}
        }
        return bestHit;
    }

    function spawnLaunchVfx(dim, muzzleLoc, dir, scaleNorm, density) {
        const flashVars = buildMolangVars(vars => {
            vars.setFloat("variable.fc_scale", scaleNorm);
        });
        spawnParticleSafe(dim, FX.ignition, muzzleLoc, flashVars);

        const sparkVars = buildMolangVars(vars => {
            vars.setFloat("variable.fc_dx", dir.x);
            vars.setFloat("variable.fc_dy", dir.y);
            vars.setFloat("variable.fc_dz", dir.z);
            vars.setFloat("variable.fc_count", density.muzzleSparks);
            vars.setFloat("variable.fc_scale", scaleNorm);
        });
        spawnParticleSafe(dim, FX.muzzleSparks, muzzleLoc, sparkVars);
    }

    function spawnImpactVfx(dim, hitLoc, scaleNorm, density, players) {
        playSoundAt(dim, SFX.impact, hitLoc, { pitch: 0.94 + Math.random() * 0.14, maxDistance: 26 });
        if (!hasNearbyPlayer(players, dim.id, hitLoc, FIRE_CHARGE_CONFIG.IMPACT_PARTICLE_VIEW_DISTANCE)) return;
        const burstVars = buildMolangVars(vars => {
            vars.setFloat("variable.fc_count", density.impactBurst);
            vars.setFloat("variable.fc_scale", scaleNorm);
        });
        spawnParticleSafe(dim, FX.impactBurst, hitLoc, burstVars);

        const emberVars = buildMolangVars(vars => {
            vars.setFloat("variable.fc_count", density.impactEmbers);
            vars.setFloat("variable.fc_scale", scaleNorm);
        });
        spawnParticleSafe(dim, FX.impactEmbers, hitLoc, emberVars);

        const smokeVars = buildMolangVars(vars => {
            vars.setFloat("variable.fc_count", density.impactSmoke);
            vars.setFloat("variable.fc_scale", scaleNorm);
        });
        spawnParticleSafe(dim, FX.impactSmoke, hitLoc, smokeVars);
    }

    function computeLaggedTrailSegment(rec) {
        const dir = rec.dir;
        const p0 = rec.muzzleLoc;
        const h = rec.locHistory;
        if (rec.flightTicks < 2) return null;

        if (rec.flightTicks === 2) {
            return {
                start: p0,
                end: {
                    x: p0.x + (h[1].x - p0.x) * 0.35,
                    y: p0.y + (h[1].y - p0.y) * 0.35,
                    z: p0.z + (h[1].z - p0.z) * 0.35
                }
            };
        }

        // Spawn JS wake strictly 2 server ticks behind nextLoc so client entity
        // teleport interpolation can never render the trail ahead of the 3D model.
        const tailBack = 0.4 * rec.scaleNorm;
        const rawStart = h[(rec.flightTicks - 3) & 3];
        const rawEnd = h[(rec.flightTicks - 2) & 3];
        const end = {
            x: rawEnd.x - dir.x * tailBack,
            y: rawEnd.y - dir.y * tailBack,
            z: rawEnd.z - dir.z * tailBack
        };
        const endAlong = (end.x - p0.x) * dir.x + (end.y - p0.y) * dir.y + (end.z - p0.z) * dir.z;
        if (endAlong <= 0.05) return null;

        const rawStartOff = {
            x: rawStart.x - dir.x * tailBack,
            y: rawStart.y - dir.y * tailBack,
            z: rawStart.z - dir.z * tailBack
        };
        const startAlong =
            (rawStartOff.x - p0.x) * dir.x + (rawStartOff.y - p0.y) * dir.y + (rawStartOff.z - p0.z) * dir.z;
        const start = startAlong >= 0 ? rawStartOff : p0;
        return { start, end };
    }

    function spawnTrailVfx(rec, density, players) {
        if (rec.flightTicks % density.trailStep !== 0) return;
        const seg = computeLaggedTrailSegment(rec);
        if (!seg) return;
        if (!hasNearbyPlayer(players, rec.dimensionId, seg.end, FIRE_CHARGE_CONFIG.PARTICLE_VIEW_DISTANCE)) return;

        const crowdFactor = activeProjectiles.length > 12 ? 2 : 1;

        const dx = seg.end.x - seg.start.x;
        const dy = seg.end.y - seg.start.y;
        const dz = seg.end.z - seg.start.z;
        const count = Math.max(
            1,
            crowdFactor > 1 ? Math.floor(density.trailFlames / crowdFactor) : density.trailFlames
        );
        // Direction and scale do not change in flight. Flame and ember
        // emitters consume the same four values throughout this projectile.
        const right = rec.right;
        const up = rec.up;
        const spiralRadius = 0.085 * rec.scaleNorm;

        for (let i = 0; i < count; i++) {
            const frac = (i + 0.5) / count;
            const angle = (rec.flightTicks - 1 + frac) * 1.9;
            const cos = Math.cos(angle),
                sin = Math.sin(angle);
            const offX = (right.x * cos + up.x * sin) * spiralRadius;
            const offY = (right.y * cos + up.y * sin) * spiralRadius;
            const offZ = (right.z * cos + up.z * sin) * spiralRadius;
            const pos = {
                x: seg.start.x + dx * frac + offX,
                y: seg.start.y + dy * frac + offY,
                z: seg.start.z + dz * frac + offZ
            };
            spawnParticleSafe(rec.dimension, FX.trailFlame, pos, rec.trailVars);
        }

        if (Math.random() < density.trailEmberChance / crowdFactor) {
            spawnParticleSafe(
                rec.dimension,
                FX.trailEmber,
                {
                    x: seg.start.x + dx * 0.45,
                    y: seg.start.y + dy * 0.45,
                    z: seg.start.z + dz * 0.45
                },
                rec.trailVars
            );
        }

        if (Math.random() < density.trailSmokeChance / crowdFactor) {
            spawnParticleSafe(
                rec.dimension,
                FX.trailSmoke,
                {
                    x: seg.start.x + dx * 0.3,
                    y: seg.start.y + dy * 0.3,
                    z: seg.start.z + dz * 0.3
                },
                rec.smokeVars
            );
        }
    }

    function releaseProjectile(player) {
        if (!isEntityValid(player) || activeCasting.has(player.id)) return false;
        const dim = player.dimension;
        const { loc: rawMuzzle, head, dir: viewDir } = computeMuzzleLocation(player);
        const muzzleLoc = computeWallSafeMuzzle(dim, head, rawMuzzle, viewDir);
        const aimPoint = computeAimConvergencePoint(dim, head, viewDir);
        const launchDir = normalizeVec({
            x: aimPoint.x - muzzleLoc.x,
            y: aimPoint.y - muzzleLoc.y,
            z: aimPoint.z - muzzleLoc.z
        });
        const rot = rotationFromVector(launchDir);
        const projScale = projectileScale;
        const scaleNorm = projScale / 0.4;
        const density = particleDensity;

        let entity;
        try {
            entity = dim.spawnEntity(FIRE_CHARGE_ENTITY_ID, muzzleLoc, { initialRotation: rot.y });
            entity.setProperty("aethelgard:yaw", rot.y);
            entity.setProperty("aethelgard:pitch", rot.x);
            entity.setProperty("aethelgard:fc_scale", projScale);
            entity.setProperty("aethelgard:fc_density", density.id);
        } catch {
            if (entity) removeEntitySafe(entity);
            return false;
        }

        if (activeProjectiles.length >= FIRE_CHARGE_CONFIG.MAX_ACTIVE_PROJECTILES) {
            const oldest = activeProjectiles.shift();
            if (oldest?.entity) removeEntitySafe(oldest.entity);
        }

        spawnLaunchVfx(dim, muzzleLoc, launchDir, scaleNorm, density);
        playSoundAt(dim, SFX.launch, muzzleLoc, {
            pitch: 0.96 + Math.random() * 0.1,
            maxDistance: 28
        });

        const shakeStrength = Number(FIRE_CHARGE_CONFIG.MICRO_SHAKE_STRENGTH);
        if (Number.isFinite(shakeStrength) && shakeStrength > 0) {
            const shakeDuration = clamp(Number(FIRE_CHARGE_CONFIG.MICRO_SHAKE_DURATION) || 0.1, 0.05, 0.25);
            try {
                player.runCommand(
                    `camerashake add @s ${shakeStrength.toFixed(3)} ${shakeDuration.toFixed(2)} positional`
                );
            } catch {}
        }

        const right = getRightVector(launchDir, rot.y);
        const up = getUpVector(launchDir, right);
        const forwardMuzzleProj =
            (muzzleLoc.x - head.x) * launchDir.x +
            (muzzleLoc.y - head.y) * launchDir.y +
            (muzzleLoc.z - head.z) * launchDir.z;
        const backSweepMax = Math.min(0.55, Math.max(0, forwardMuzzleProj));

        const trailVars = buildMolangVars(vars => {
            vars.setFloat("variable.fc_dx", launchDir.x);
            vars.setFloat("variable.fc_dy", launchDir.y);
            vars.setFloat("variable.fc_dz", launchDir.z);
            vars.setFloat("variable.fc_scale", scaleNorm);
        });
        const smokeVars = buildMolangVars(vars => vars.setFloat("variable.fc_scale", scaleNorm));
        activeProjectiles.push({
            entity,
            trailVars,
            smokeVars,
            owner: player,
            ownerId: player.id,
            dimension: dim,
            dimensionId: dim.id,
            muzzleLoc,
            loc: muzzleLoc,
            locHistory: [{ ...muzzleLoc }, {}, {}, {}],
            dir: launchDir,
            right,
            up,
            teleportOptions: { dimension: dim, rotation: { x: 0, y: rot.y }, keepVelocity: false },
            backSweepMax,
            scaleNorm,
            distanceTravelled: 0,
            flightTicks: 0
        });
        return true;
    }

    function stepSingleProjectile(rec, density, players) {
        if (!isEntityValid(rec.entity)) return false;

        rec.flightTicks++;
        if (
            rec.flightTicks > FIRE_CHARGE_CONFIG.MAX_FLIGHT_TICKS ||
            rec.distanceTravelled >= FIRE_CHARGE_CONFIG.MAX_DISTANCE
        ) {
            removeEntitySafe(rec.entity);
            return false;
        }

        const prevLoc = rec.loc;
        const dir = rec.dir;
        const stepDist = FIRE_CHARGE_CONFIG.SPEED_BLOCKS_PER_TICK;

        const blockHit = findBlockHitAlongSegment(rec.dimension, prevLoc, dir, stepDist);
        const maxEntityDist = blockHit ? blockHit.dist : stepDist;

        const rawBackSweep = rec.flightTicks === 1 ? (rec.backSweepMax ?? 0) : 0;
        const backBlockHit =
            rawBackSweep > 0
                ? findBlockHitAlongSegment(
                      rec.dimension,
                      {
                          x: prevLoc.x - dir.x * rawBackSweep,
                          y: prevLoc.y - dir.y * rawBackSweep,
                          z: prevLoc.z - dir.z * rawBackSweep
                      },
                      dir,
                      rawBackSweep
                  )
                : null;
        const backSweep = backBlockHit ? 0 : rawBackSweep;
        const sweepStart =
            backSweep > 0
                ? {
                      x: prevLoc.x - dir.x * backSweep,
                      y: prevLoc.y - dir.y * backSweep,
                      z: prevLoc.z - dir.z * backSweep
                  }
                : prevLoc;

        const entityHit = findFirstEntityHitAlongSegment(
            rec.dimension,
            sweepStart,
            dir,
            maxEntityDist + backSweep,
            rec.ownerId
        );

        if (entityHit) {
            const hitLoc = entityHit.point;
            spawnImpactVfx(rec.dimension, hitLoc, rec.scaleNorm, density, players);
            let attackerUsed = false;
            try {
                const ownerLiveInDim =
                    isEntityValid(rec.owner) &&
                    rec.owner.dimension?.id === rec.dimensionId &&
                    (rec.owner.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
                if (ownerLiveInDim) {
                    applySkillMeleeHit(rec.owner, entityHit.entity, FIRE_CHARGE_CONFIG.DAMAGE);
                    attackerUsed = true;
                }
            } catch {}
            if (!attackerUsed) {
                try {
                    entityHit.entity.applyDamage(FIRE_CHARGE_CONFIG.DAMAGE, { cause: EntityDamageCause.fire });
                } catch {}
            }
            try {
                entityHit.entity.setOnFire(FIRE_CHARGE_CONFIG.BURN_SECONDS);
            } catch {}
            igniteFireSafe(rec.dimension, { x: hitLoc.x, y: hitLoc.y - 1, z: hitLoc.z });
            removeEntitySafe(rec.entity);
            return false;
        }

        if (blockHit) {
            const hitLoc = blockHit.point;
            spawnImpactVfx(rec.dimension, hitLoc, rec.scaleNorm, density, players);
            igniteFireSafe(rec.dimension, {
                x: hitLoc.x - dir.x * 0.25,
                y: hitLoc.y - dir.y * 0.25,
                z: hitLoc.z - dir.z * 0.25
            });
            removeEntitySafe(rec.entity);
            return false;
        }

        // Four positions cover the current point and the complete delayed trail.
        const nextLoc = rec.locHistory[rec.flightTicks & 3];
        nextLoc.x = prevLoc.x + dir.x * stepDist;
        nextLoc.y = prevLoc.y + dir.y * stepDist;
        nextLoc.z = prevLoc.z + dir.z * stepDist;
        rec.loc = nextLoc;
        rec.distanceTravelled += stepDist;

        try {
            rec.entity.teleport(nextLoc, rec.teleportOptions);
        } catch {
            removeEntitySafe(rec.entity);
            return false;
        }

        spawnTrailVfx(rec, density, players);

        if (rec.flightTicks % FIRE_CHARGE_CONFIG.FLIGHT_AUDIO_INTERVAL_TICKS === 2) {
            playSoundAt(rec.dimension, SFX.flight, nextLoc, {
                pitch: 0.95 + Math.random() * 0.14,
                fullVolumeDistance: 2,
                maxDistance: 16
            });
        }

        return true;
    }

    function cast(player) {
        if (!isEntityValid(player)) return false;
        const playerId = player.id;
        if (activeCasting.has(playerId)) return false;

        if (!manaPool.spend(player, FIRE_CHARGE_CONFIG.MANA_COST)) {
            notifyInsufficientMana(player, SKILL_NAMES.fireCharge, FIRE_CHARGE_CONFIG.MANA_COST);
            playSoundFor(player, "note.bass", { pitch: 0.5 });
            return false;
        }

        const nowTime = Date.now();
        if (nowTime > (playerArmState.get(playerId) || 0)) {
            try {
                player.playAnimation(BASIC_ATTACK_ANIM);
            } catch {}
        }
        playerArmState.set(playerId, nowTime + FIRE_CHARGE_CONFIG.ARM_HOLD_MS);

        return releaseProjectile(player);
    }

    function update(players, online) {
        if (!playerArmState.size && !activeProjectiles.length) return;
        if (playerArmState.size) {
            const currentTickTime = Date.now();
            for (const [id, holdUntil] of playerArmState) {
                if (currentTickTime <= holdUntil || activeCasting.has(id)) continue;
                const player = online.get(id);
                playerArmState.delete(id);
                if (isEntityValid(player)) {
                    try {
                        player.playAnimation(BASIC_ATTACK_END_ANIM);
                    } catch {}
                }
            }
        }

        // 2. Step all active 3D projectiles
        if (activeProjectiles.length > 0) {
            const density = particleDensity;
            for (let i = activeProjectiles.length - 1; i >= 0; i--) {
                const rec = activeProjectiles[i];
                let alive = false;
                try {
                    alive = stepSingleProjectile(rec, density, players);
                } catch {
                    removeEntitySafe(rec?.entity);
                    alive = false;
                }
                if (!alive) {
                    activeProjectiles.splice(i, 1);
                }
            }
        }
    }

    function cancel(playerId) {
        playerArmState.delete(playerId);
    }

    function cleanOrphans() {
        for (const dimId of ["overworld", "nether", "the_end"]) {
            try {
                const dim = mcWorld.getDimension(dimId);
                for (const ent of dim.getEntities({ type: FIRE_CHARGE_ENTITY_ID })) {
                    removeEntitySafe(ent);
                }
            } catch {}
        }
    }

    return {
        cast,
        update,
        cancel,
        cleanOrphans
    };
}

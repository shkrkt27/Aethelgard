import { SOLAR_CIRCLE_ID } from "../../core/helper_entities.js";
import { normalizeYaw } from "../../core/spatial.js";
import { removeEntitySafe, isEntityValid } from "../../core/entity_utils.js";
import { system, world } from "@minecraft/server";
import { activeCasting } from "../../core/active_casting.js";
import { igniteFireSafe } from "../../core/fire_impact.js";
import { manaPool, SPELL_COST } from "../../core/mana.js";
import { notifyInsufficientMana, SKILL_NAMES } from "../../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../../core/spell_audio.js";
import { hasSafeguard } from "../../weapons/feixiao/feixiao_safeguard.js";
import { SOLAR_BEAM_START, SOLAR_BEAM_WIDTH_SCALE, renderSolarBeam } from "./solar_beam_visual.js";

const TWO_PI = Math.PI * 2;

const SOLAR_BEAM_RADIUS = 1.5 * SOLAR_BEAM_WIDTH_SCALE;
const SOLAR_CHARGE_TICKS = 50; // 2.5s synchronized with animation.aethelgard.solar_charge
const SOLAR_FIRE_TICKS = 220; // 11.0s synchronized with animation.aethelgard.solar_fire and the beam audio.
const SOLAR_TOTAL_TICKS = SOLAR_CHARGE_TICKS + SOLAR_FIRE_TICKS;
const SOLAR_SOUND_SEGMENT_TICKS = 10; // Half-second clips keep the sound source with the caster.
const SOLAR_CIRCLE_OFFSET = 2.35;
const SOLAR_SLOWNESS_AMPLIFIER = 3; // Level 4 (Slowness IV)
const SOLAR_FIRE_OFFSETS = [
    { x: -1, z: -1 },
    { x: 0, z: -1 },
    { x: 1, z: -1 },
    { x: -1, z: 0 },
    { x: 0, z: 0 },
    { x: 1, z: 0 },
    { x: -1, z: 1 },
    { x: 0, z: 1 },
    { x: 1, z: 1 }
];

const SOLAR_HELIX_COS = new Float64Array(201);
const SOLAR_HELIX_SIN = new Float64Array(201);
for (let d = 0; d <= 200; d++) {
    const a = d * 1.6;
    SOLAR_HELIX_COS[d] = Math.cos(a);
    SOLAR_HELIX_SIN[d] = Math.sin(a);
}

function clampPitch(angle) {
    if (!Number.isFinite(angle)) return 0;
    return Math.max(-90, Math.min(90, angle));
}

export function cleanSolarCircleOrphans() {
    for (const dimId of ["overworld", "nether", "the_end"]) {
        try {
            const dim = world.getDimension(dimId);
            for (const ent of dim.getEntities({ type: SOLAR_CIRCLE_ID })) {
                removeEntitySafe(ent);
            }
        } catch {}
    }
}

export function createSolarBeam({ isHelperEntity, spawnParticleSafe, getEntitiesSafe }) {
    const playerSolarCleanup = new Map();

    function cast(source) {
        const playerId = source.id;
        const dim = source.dimension;
        const sLoc = source.location;
        if (playerSolarCleanup.has(playerId)) return;
        if (!manaPool.spend(source, SPELL_COST.solarBeam)) {
            notifyInsufficientMana(source, SKILL_NAMES.solarBeam, SPELL_COST.solarBeam);
            playSoundFor(source, "note.bass", { pitch: 0.5 });
            return;
        }

        activeCasting.add(playerId);

        const hitThisPulse = new Set();
        const sample = { x: 0, y: 0, z: 0 };
        const damageSource = { cause: "magic", damagingEntity: source };
        const rayOptions = { maxDistance: 200 };
        const broadPhase = { location: sample, maxDistance: 13, closest: 1 };
        // Bedrock reads Vector3 synchronously during spawnParticle.
        function emit(type, x, y, z) {
            sample.x = x;
            sample.y = y;
            sample.z = z;
            spawnParticleSafe(dim, type, sample);
        }

        let phaseTick = 0;
        let solarCircle = null;
        let lastYaw, lastPitch;

        const computeBeamRay = () => {
            const headLoc = source.getHeadLocation();
            const vDir = source.getViewDirection();
            const rot = source.getRotation();
            const origin = { x: headLoc.x, y: headLoc.y - 0.18, z: headLoc.z };
            let maxDist = 200;
            let fireImpactLoc = null;

            try {
                const raycast = source.getBlockFromViewDirection(rayOptions);
                if (raycast && raycast.block) {
                    const bLoc = raycast.block.location;
                    fireImpactLoc = { x: bLoc.x, y: bLoc.y, z: bLoc.z };
                    maxDist = Math.hypot(bLoc.x - origin.x, bLoc.y - origin.y, bLoc.z - origin.z);
                }
            } catch {}

            const circleDist = Math.min(SOLAR_CIRCLE_OFFSET, Math.max(1.2, maxDist - 0.25));
            const circleLoc = {
                x: origin.x + vDir.x * circleDist,
                y: origin.y + vDir.y * circleDist,
                z: origin.z + vDir.z * circleDist
            };
            return { origin, vDir, rot, maxDist, fireImpactLoc, circleLoc };
        };

        const updateSolarCircle = (circleLoc, rot) => {
            if (!solarCircle) return;
            try {
                if (!isEntityValid(solarCircle)) return;
                const yaw = normalizeYaw(rot?.y);
                const pitch = clampPitch(rot?.x);
                if (lastYaw !== yaw) {
                    solarCircle.setProperty("aethelgard:yaw", yaw);
                    lastYaw = yaw;
                }
                if (lastPitch !== pitch) {
                    solarCircle.setProperty("aethelgard:pitch", pitch);
                    lastPitch = pitch;
                }
                solarCircle.teleport(circleLoc, { dimension: dim, rotation: { x: 0, y: yaw } });
            } catch {}
        };

        try {
            source.playAnimation("animation.aethelgard.solar_charge");
        } catch {}
        playSoundAt(dim, "aethelgard.solar_charge.0", sLoc);
        try {
            source.addEffect("slowness", SOLAR_TOTAL_TICKS + 5, {
                amplifier: SOLAR_SLOWNESS_AMPLIFIER,
                showParticles: false
            });
        } catch {}

        try {
            const initRay = computeBeamRay();
            const initYaw = normalizeYaw(initRay.rot?.y);
            try {
                solarCircle = dim.spawnEntity(SOLAR_CIRCLE_ID, initRay.circleLoc, { initialRotation: initYaw });
            } catch (spawnErr) {
                solarCircle = dim.spawnEntity(SOLAR_CIRCLE_ID, initRay.circleLoc);
            }
            updateSolarCircle(initRay.circleLoc, initRay.rot);
        } catch (e) {
            solarCircle = null;
        }

        let cleanedUp = false;
        const cleanupSolar = (playEndAnim = true) => {
            if (cleanedUp) return;
            cleanedUp = true;
            playerSolarCleanup.delete(playerId);
            activeCasting.delete(playerId);
            system.clearRun(solarInterval);
            const activeCircle = solarCircle;
            solarCircle = null;
            if (playEndAnim && activeCircle) {
                try {
                    if (isEntityValid(activeCircle)) {
                        activeCircle.setProperty("aethelgard:closing", true);
                        system.runTimeout(() => removeEntitySafe(activeCircle), 8);
                    } else {
                        removeEntitySafe(activeCircle);
                    }
                } catch (e) {
                    removeEntitySafe(activeCircle);
                }
            } else {
                removeEntitySafe(activeCircle);
            }
            try {
                source.removeEffect("slowness");
            } catch {}
            if (playEndAnim) {
                try {
                    source.playAnimation("animation.aethelgard.solar_end");
                } catch {}
            }
        };
        playerSolarCleanup.set(playerId, cleanupSolar);

        const solarInterval = system.runInterval(() => {
            try {
                if (
                    !isEntityValid(source) ||
                    source.dimension.id !== dim.id ||
                    (source.getComponent("minecraft:health")?.currentValue ?? 0) <= 0
                ) {
                    cleanupSolar(false);
                    return;
                }

                phaseTick++;
                if (phaseTick > SOLAR_TOTAL_TICKS) {
                    cleanupSolar(true);
                    return;
                }

                // Keep Slowness 4 active across both charge and beam firing while allowing movement and jumps.
                try {
                    const slowEffect = source.getEffect("slowness");
                    if (
                        !slowEffect ||
                        slowEffect.amplifier < SOLAR_SLOWNESS_AMPLIFIER ||
                        (slowEffect.duration >= 0 && slowEffect.duration < 10)
                    ) {
                        source.addEffect("slowness", SOLAR_TOTAL_TICKS - phaseTick + 5, {
                            amplifier: SOLAR_SLOWNESS_AMPLIFIER,
                            showParticles: false
                        });
                    }
                } catch {}

                const { origin, vDir, rot, maxDist, fireImpactLoc, circleLoc } = computeBeamRay();
                updateSolarCircle(circleLoc, rot);

                if (phaseTick < SOLAR_CHARGE_TICKS) {
                    if (phaseTick % SOLAR_SOUND_SEGMENT_TICKS === 0) {
                        const segment = phaseTick / SOLAR_SOUND_SEGMENT_TICKS;
                        playSoundAt(dim, `aethelgard.solar_charge.${segment}`, source.location);
                    }
                    if (phaseTick % 2 === 0) {
                        const rnd = Math.random;
                        for (let s = 0; s < 5; s++) {
                            const r = 0.6 + rnd() * 2.2,
                                a = rnd() * TWO_PI,
                                dy = (rnd() - 0.5) * 2.2;
                            spawnParticleSafe(dim, s === 0 ? "minecraft:basic_flame_particle" : "minecraft:endrod", {
                                x: circleLoc.x + Math.cos(a) * r,
                                y: circleLoc.y + dy,
                                z: circleLoc.z + Math.sin(a) * r
                            });
                        }
                    }
                    return;
                }

                if (phaseTick === SOLAR_CHARGE_TICKS) {
                    try {
                        source.playAnimation("animation.aethelgard.solar_fire");
                    } catch {}
                }

                const fireTick = phaseTick - SOLAR_CHARGE_TICKS;
                // Each section starts at the caster's current position and can be heard by nearby players.
                if (fireTick < SOLAR_FIRE_TICKS && fireTick % SOLAR_SOUND_SEGMENT_TICKS === 0) {
                    const segment = fireTick / SOLAR_SOUND_SEGMENT_TICKS;
                    playSoundAt(dim, `aethelgard.solar_fire.${segment}`, origin);
                }

                if (fireTick % 2 === 0 || fireTick === 1) {
                    const lastSample = Math.floor(maxDist);
                    try {
                        renderSolarBeam(dim, origin, vDir, lastSample, fireTick, SOLAR_FIRE_TICKS, spawnParticleSafe);
                    } catch {
                        /* A particle variable failure must not interrupt the cast. */
                    }
                    const hx = origin.x,
                        hy = origin.y,
                        hz = origin.z;
                    const vx = vDir.x,
                        vy = vDir.y,
                        vz = vDir.z;
                    const rnd = Math.random;
                    const flatMag = Math.hypot(vx, vz);
                    const rightX = flatMag > 0.000001 ? vz / flatMag : 1;
                    const rightZ = flatMag > 0.000001 ? -vx / flatMag : 0;
                    const upX = vy * rightZ,
                        upY = vz * rightX - vx * rightZ,
                        upZ = -vy * rightX;
                    const firePhase = fireTick * 0.35;
                    const cosF = Math.cos(firePhase),
                        sinF = Math.sin(firePhase);

                    for (let d = SOLAR_BEAM_START; d <= lastSample; d += 1) {
                        const bx = hx + vx * d,
                            by = hy + vy * d,
                            bz = hz + vz * d;
                        emit("minecraft:basic_flame_particle", bx, by, bz);

                        const cosD = SOLAR_HELIX_COS[d],
                            sinD = SOLAR_HELIX_SIN[d];
                        const cosA = cosF * cosD - sinF * sinD;
                        const sinA = sinF * cosD + cosF * sinD;
                        const radius = SOLAR_BEAM_RADIUS * (0.7 + rnd() * 0.3);
                        const ringX = cosA * radius,
                            ringY = sinA * radius;
                        const ox = rightX * ringX + upX * ringY,
                            oy = upY * ringY,
                            oz = rightZ * ringX + upZ * ringY;
                        emit("minecraft:basic_flame_particle", bx + ox, by + oy, bz + oz);
                        emit("minecraft:basic_flame_particle", bx - ox, by - oy, bz - oz);

                        if (rnd() < 0.3)
                            emit(
                                "minecraft:endrod",
                                bx + (rnd() - 0.5) * 1.2,
                                by + (rnd() - 0.5) * 1.2,
                                bz + (rnd() - 0.5) * 1.2
                            );
                        if (rnd() < 0.2)
                            emit("minecraft:blue_flame_particle", bx - ox * 0.8, by - oy * 0.8, bz - oz * 0.8);
                    }
                }

                if (fireTick > 0 && fireTick % 5 === 0) {
                    if (fireImpactLoc) {
                        for (const off of SOLAR_FIRE_OFFSETS) {
                            igniteFireSafe(dim, {
                                x: fireImpactLoc.x + off.x,
                                y: fireImpactLoc.y,
                                z: fireImpactLoc.z + off.z
                            });
                        }
                    }

                    hitThisPulse.clear();
                    let checkFrom = 10,
                        occupied = 0;
                    for (let d = 2; d <= maxDist; d += 4) {
                        // Five radius-4 samples fit within 8 + 4 blocks of their
                        // midpoint. Leave one extra block for position precision.
                        if (d >= checkFrom && d + 16 <= maxDist) {
                            sample.x = origin.x + vDir.x * (d + 8);
                            sample.y = origin.y + vDir.y * (d + 8);
                            sample.z = origin.z + vDir.z * (d + 8);
                            checkFrom = d + 20;
                            try {
                                if (!dim.getEntities(broadPhase).length) {
                                    occupied = 0;
                                    d += 16;
                                    continue;
                                }
                                // No more speculative lookups in a crowded corridor.
                                if (++occupied === 2) checkFrom = Infinity;
                            } catch {
                                /* Keep all native radius checks on failure. */
                            }
                        }
                        sample.x = origin.x + vDir.x * d;
                        sample.y = origin.y + vDir.y * d;
                        sample.z = origin.z + vDir.z * d;
                        const targets = getEntitiesSafe(dim, sample, 4.0);
                        for (const ent of targets) {
                            if (
                                hitThisPulse.has(ent.id) ||
                                ent.id === playerId ||
                                isHelperEntity(ent) ||
                                ent.typeId === "minecraft:item" ||
                                ent.typeId === "minecraft:xp_orb"
                            )
                                continue;
                            hitThisPulse.add(ent.id);
                            try {
                                ent.applyDamage(5, damageSource);
                            } catch {}
                            try {
                                if (!hasSafeguard(ent)) ent.applyKnockback(vDir.x, vDir.z, 2.0, 0.2);
                            } catch {}
                            try {
                                ent.setOnFire(5);
                            } catch {}
                        }
                    }
                }
            } catch (err) {
                cleanupSolar(false);
            }
        }, 1);
    }

    return {
        cast,
        isActive: id => playerSolarCleanup.has(id),
        cancel: id => playerSolarCleanup.get(id)?.(false)
    };
}

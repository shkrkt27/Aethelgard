import { EntityDamageCause, EquipmentSlot, MolangVariableMap, system, world } from "@minecraft/server";
import { activeCasting } from "../core/active_casting.js";
import { applyArmorPiercingHit, applySkillMeleeHit, isSkillMeleeHit } from "../core/melee_damage.js";
import { playSoundAt, playSoundFor } from "../core/spell_audio.js";
import { SUSANO_LIGHT } from "../core/susano_light.js";
import { isProtectedPlayer } from "../core/target_selector.js";
import { resetFeixiaoDash } from "./feixiao_dash.js";
import {
    computeCameraBasis,
    computeRightNozzlePosition,
    computeVoxelExitDist,
    FEIXIAO_COMBO_STAGES,
    FEIXIAO_FX_ID,
    FEIXIAO_GUNBLADES,
    FEIXIAO_MELEE_HEIGHT_TOLERANCE,
    FEIXIAO_MELEE_RANGE,
    FEIXIAO_SHOT_BASE_HIT_RADIUS,
    FEIXIAO_SHOT_MAX_RANGE,
    intersectPiercingRayWithEntity,
    isTargetInMeleeArc,
    normalizeVec3,
    resolveComboClick
} from "./feixiao_combat_math.js";

export { FEIXIAO_FX_ID, FEIXIAO_GUNBLADES };

const POSE_CONTROLLER = "controller.animation.aethelgard.feixiao_attack";
const FIRST_PERSON_POSE_CONTROLLER = "controller.animation.aethelgard.feixiao_first_person";
const UNEQUIPPED = `!q.is_item_name_any('slot.weapon.mainhand', 0, '${FEIXIAO_GUNBLADES}')`;

const EXCLUDED_ENTITY_TYPES = new Set([
    "minecraft:item",
    "minecraft:xp_orb",
    "minecraft:armor_stand",
    "minecraft:lightning_bolt",
    "minecraft:area_effect_cloud",
    "minecraft:minecart",
    "minecraft:boat",
    "minecraft:chest_boat",
    "minecraft:thrown_trident",
    "minecraft:arrow",
    "minecraft:snowball",
    "minecraft:ender_pearl",
    "aethelgard:susano_combo_fx",
    "aethelgard:tsukumo_fx",
    "aethelgard:tsukumo_needle",
    "aethelgard:amaterasu_probe",
    "aethelgard:target_mark",
    "aethelgard:ruin_echo",
    "aethelgard:chronos_dial",
    "aethelgard:solar_circle",
    "aethelgard:fire_charge_projectile",
    "aethelgard:gravitation_pull_vfx",
    FEIXIAO_FX_ID
]);

const ENTITY_CAPSULE_OVERRIDES = Object.freeze({
    "minecraft:ender_dragon": { radius: 2.35, height: 3.8 },
    "minecraft:ghast":        { radius: 2.05, height: 4.0 },
    "minecraft:ravager":      { radius: 1.15, height: 2.3 },
    "minecraft:warden":       { radius: 0.85, height: 2.9 },
    "minecraft:iron_golem":   { radius: 0.92, height: 2.7 },
    "minecraft:wither":       { radius: 0.90, height: 3.4 },
    "minecraft:enderman":     { radius: 0.68, height: 2.9 },
    "minecraft:spider":       { radius: 0.88, height: 1.0 },
    "minecraft:cave_spider":  { radius: 0.65, height: 0.7 },
    "minecraft:silverfish":   { radius: 0.55, height: 0.5 },
    "minecraft:slime":        { radius: 1.05, height: 1.6 },
    "minecraft:magma_cube":   { radius: 1.05, height: 1.6 },
    "minecraft:horse":        { radius: 0.85, height: 1.7 }
});

// Active runtime state per player
const combos = new Map();       // playerId -> { player, rig, index, start, lastInput, queued }
const idleGrips = new Set();    // playerIds currently playing idle dual-wield hold

function isEntityValid(entity) {
    try {
        return !!entity && (typeof entity.isValid === "function" ? entity.isValid() : entity.isValid !== false);
    } catch {
        return false;
    }
}

function removeEntitySafe(entity) {
    if (!entity) return;
    try { entity.remove(); }
    catch { try { entity.triggerEvent("aethelgard:despawn"); } catch {} }
}

function spawnParticleSafe(dim, particleId, loc, variables) {
    try {
        if (variables) dim.spawnParticle(particleId, loc, variables);
        else dim.spawnParticle(particleId, loc);
    } catch {}
}

export function holdingFeixiaoGunblades(player) {
    try {
        return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand)?.typeId === FEIXIAO_GUNBLADES;
    } catch {
        return false;
    }
}

function isValidCombatTarget(attacker, target) {
    if (!isEntityValid(target) || target.id === attacker.id) return false;
    if (EXCLUDED_ENTITY_TYPES.has(target.typeId)) return false;
    try {
        if (target.hasTag?.("no_pvp")) return false;
        if (target.typeId === "minecraft:player") {
            if (world.gameRules?.pvp === false) return false;
            if (isProtectedPlayer(target)) return false;
        }
        const familyComp = target.getComponent("minecraft:type_family");
        if (familyComp?.hasTypeFamily?.("inanimate") ||
            familyComp?.hasTypeFamily?.("projectile") ||
            familyComp?.hasTypeFamily?.("damage") ||
            familyComp?.hasTypeFamily?.("npc")) {
            return false;
        }
        const hp = target.getComponent("minecraft:health");
        if (hp) {
            if (hp.currentValue <= 0) return false;
        } else if (target.typeId !== "minecraft:ender_crystal") {
            return false;
        }
    } catch {
        return false;
    }
    return true;
}

function clearCombo(playerId, resetGrip = true) {
    if (resetGrip) idleGrips.delete(playerId);
    const combo = combos.get(playerId);
    combos.delete(playerId);
    if (combo?.rig) removeEntitySafe(combo.rig);
}

export function cleanFeixiaoOrphans() {
    for (const dimId of ["overworld", "nether", "the_end"]) {
        try {
            const dim = world.getDimension(dimId);
            for (const ent of dim.getEntities({ type: FEIXIAO_FX_ID })) {
                removeEntitySafe(ent);
            }
        } catch {}
    }
}

// ========================================================
// IDLE GRIP MANAGEMENT (3P MARTIAL GUARD + 1P JAVA DUAL WIELD)
// ========================================================
export function updateFeixiaoGrip(player, mainhand) {
    if (!isEntityValid(player) || activeCasting.has(player.id) || mainhand?.typeId !== FEIXIAO_GUNBLADES) {
        idleGrips.delete(player?.id);
        return;
    }
    const combo = combos.get(player.id);
    if (combo && system.currentTick - combo.start < FEIXIAO_COMBO_STAGES[combo.index].poseTicks) return;
    if (idleGrips.has(player.id)) return;

    try {
        player.playAnimation("animation.aethelgard.feixiao.hold_tp", {
            controller: POSE_CONTROLLER,
            stopExpression: UNEQUIPPED,
            blendOutTime: 0.1
        });
    } catch {}
    try {
        player.playAnimation("animation.aethelgard.feixiao.hold_fp", {
            controller: FIRST_PERSON_POSE_CONTROLLER,
            players: [player],
            stopExpression: UNEQUIPPED,
            blendOutTime: 0
        });
    } catch {}
    idleGrips.add(player.id);
}

// ========================================================
// HITS 1, 2, 3: MELEE SLASH IMPACT (15.25 NON-CRIT)
// ========================================================
function applyMeleeStageImpact(player, stage) {
    const dim = player.dimension;
    const origin = player.location;
    const rot = player.getRotation();
    const yaw = rot.y;
    const rad = yaw * (Math.PI / 180);
    const facingX = -Math.sin(rad);
    const facingZ = Math.cos(rad);

    // Query centered on player origin so the search sphere is an exact superset of isTargetInMeleeArc
    let candidates = [];
    try {
        candidates = dim.getEntities({
            location: origin,
            maxDistance: Math.hypot(FEIXIAO_MELEE_RANGE, FEIXIAO_MELEE_HEIGHT_TOLERANCE) + 0.05,
            excludeTags: ["no_pvp"],
            excludeFamilies: ["damage", "npc"]
        });
    } catch {
        candidates = [];
    }

    let hitAny = false;
    for (const target of candidates) {
        if (!isValidCombatTarget(player, target)) continue;
        try {
            if (!isTargetInMeleeArc(origin, yaw, target.location)) continue;
            const dealt = applySkillMeleeHit(player, target, stage.damage);
            if (dealt) {
                hitAny = true;
                try {
                    target.applyKnockback(
                        { x: facingX * stage.knockbackHoriz, z: facingZ * stage.knockbackHoriz },
                        stage.knockbackVert
                    );
                } catch {}
                const tLoc = target.location;
                spawnParticleSafe(dim, "aethelgard:feixiao_wind_trail", {
                    x: tLoc.x, y: tLoc.y + 1.0, z: tLoc.z
                });
            }
        } catch {}
    }

    // Crisp visual slash arc motes directly in front of the player (visible in both 1P & 3P, pitch-aware!)
    try {
        const head = player.getHeadLocation();
        const { fwd, right, up } = computeCameraBasis(player.getViewDirection(), yaw);
        const samples = 7;
        for (let i = 0; i < samples; i++) {
            const u = i / (samples - 1); // 0 -> 1
            let sOff, yOff;
            if (stage.strike === 1) {
                // High-right -> low-left diagonal cross-slash
                sOff = 0.85 - u * 1.70;
                yOff = 0.35 - u * 0.80;
            } else if (stage.strike === 2) {
                // High-left -> low-right diagonal cross-slash
                sOff = -0.85 + u * 1.70;
                yOff = 0.35 - u * 0.80;
            } else {
                // Hit 3: Rising uppercut from crossed low-right -> high-left!
                sOff = 0.65 - u * 1.30;
                yOff = -0.60 + u * 1.35;
            }
            spawnParticleSafe(dim, "aethelgard:feixiao_wind_trail", {
                x: head.x + fwd.x * 1.65 + right.x * sOff + up.x * yOff,
                y: head.y + fwd.y * 1.65 + right.y * sOff + up.y * yOff,
                z: head.z + fwd.z * 1.65 + right.z * sOff + up.z * yOff
            });
        }
    } catch {}

    if (hitAny) {
        playSoundAt(dim, "game.player.attack.strong", origin, { maxDistance: 24, pitch: stage.strike === 3 ? 1.25 : 1.08 });
    }
    if (stage.shake) {
        try { player.runCommand("camerashake add @s " + stage.shake); } catch {}
    }
}

// ========================================================
// HIT 4 FINISHER: 10-BLOCK ARMOR-PIERCING CRIT SHOT (19.75) + NOZZLE FIRE + HEAVY RECOIL
// ========================================================
function isTransparentLightBlock(block) {
    return !!block && (block.typeId === SUSANO_LIGHT || block.typeId.startsWith("minecraft:light_block"));
}

function findSolidBlockHitAlongRay(dim, origin, dir, maxDist) {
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
            if (!ray?.block || ray.block.isAir || ray.block.isLiquid) return null;
            const bLoc = ray.block.location;
            const fLoc = ray.faceLocation ?? { x: 0.5, y: 0.5, z: 0.5 };
            const hitPos = {
                x: bLoc.x + fLoc.x,
                y: bLoc.y + fLoc.y,
                z: bLoc.z + fLoc.z
            };
            const stepDist = Math.hypot(hitPos.x - cursor.x, hitPos.y - cursor.y, hitPos.z - cursor.z);
            if (isTransparentLightBlock(ray.block)) {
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
                // If stepping past the light block enters an immediately adjacent solid block, report its entry face.
                try {
                    const nextBlock = dim.getBlock(cursor);
                    if (nextBlock && !nextBlock.isAir && !nextBlock.isLiquid &&
                        !isTransparentLightBlock(nextBlock) && nextBlock.isSolid !== false) {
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
                point: hitPos,
                dist: traveled + stepDist
            };
        } catch {
            return null;
        }
    }
    return null;
}

function firePiercingFinisherShot(player, stage) {
    const dim = player.dimension;
    const headLoc = player.getHeadLocation();
    const viewDir = normalizeVec3(player.getViewDirection());
    const yaw = player.getRotation().y;
    const maxRange = stage.range ?? FEIXIAO_SHOT_MAX_RANGE;

    // 1. Check solid-block occlusion along the 10-block aim ray (pass through grass/flowers/water/susano_light!)
    let shotLength = maxRange;
    let blockImpactLoc = null;
    const blockHit = findSolidBlockHitAlongRay(dim, headLoc, viewDir, maxRange);
    if (blockHit && blockHit.dist < shotLength) {
        shotLength = Math.max(0.05, blockHit.dist);
        blockImpactLoc = blockHit.point;
    }

    // 2. Spawn blazing muzzle fire & sparks directly at the right gunblade's nozzle (wall-safe & pitch-aligned)!
    const nozzleForward = Math.min(1.50, Math.max(0.08, shotLength - 0.12));
    const nozzleLoc = computeRightNozzlePosition(headLoc, viewDir, yaw, nozzleForward);
    try {
        const muzzleVars = new MolangVariableMap();
        muzzleVars.setFloat("variable.fx_dx", viewDir.x);
        muzzleVars.setFloat("variable.fx_dy", viewDir.y);
        muzzleVars.setFloat("variable.fx_dz", viewDir.z);
        muzzleVars.setFloat("variable.fx_scale", 1.2);
        spawnParticleSafe(dim, "aethelgard:feixiao_muzzle_fire", nozzleLoc, muzzleVars);
        spawnParticleSafe(dim, "aethelgard:feixiao_muzzle_sparks", nozzleLoc, muzzleVars);
        spawnParticleSafe(dim, "minecraft:basic_flame_particle", nozzleLoc);
    } catch {
        spawnParticleSafe(dim, "aethelgard:feixiao_muzzle_fire", nozzleLoc);
        spawnParticleSafe(dim, "aethelgard:feixiao_muzzle_sparks", nozzleLoc);
        spawnParticleSafe(dim, "minecraft:basic_flame_particle", nozzleLoc);
    }
    system.runTimeout(() => {
        spawnParticleSafe(dim, "aethelgard:feixiao_muzzle_smoke", nozzleLoc);
    }, 2);

    // 3. Spawn blazing 10-block piercing shot tracer beam from nozzle straight along the player's exact aim ray
    const beamVars = (() => {
        try {
            const m = new MolangVariableMap();
            m.setFloat("variable.fx_dx", viewDir.x);
            m.setFloat("variable.fx_dy", viewDir.y);
            m.setFloat("variable.fx_dz", viewDir.z);
            return m;
        } catch { return undefined; }
    })();
    const beamTarget = {
        x: headLoc.x + viewDir.x * shotLength,
        y: headLoc.y + viewDir.y * shotLength,
        z: headLoc.z + viewDir.z * shotLength
    };
    const beamVec = {
        x: beamTarget.x - nozzleLoc.x,
        y: beamTarget.y - nozzleLoc.y,
        z: beamTarget.z - nozzleLoc.z
    };
    const beamDist = Math.hypot(beamVec.x, beamVec.y, beamVec.z);
    const beamDot = beamVec.x * viewDir.x + beamVec.y * viewDir.y + beamVec.z * viewDir.z;
    if (beamDist > 0.15 && beamDot > 0.05) {
        const beamStep = 0.65;
        for (let d = 0.20; d <= beamDist; d += beamStep) {
            const frac = d / beamDist;
            const px = nozzleLoc.x + beamVec.x * frac;
            const py = nozzleLoc.y + beamVec.y * frac;
            const pz = nozzleLoc.z + beamVec.z * frac;
            spawnParticleSafe(dim, "aethelgard:feixiao_pierce_beam", { x: px, y: py, z: pz }, beamVars);
            if (d < 2.2) {
                spawnParticleSafe(dim, "minecraft:basic_flame_particle", { x: px, y: py, z: pz });
            }
        }
    }
    if (blockImpactLoc) {
        spawnParticleSafe(dim, "aethelgard:feixiao_pierce_hit", blockImpactLoc);
        spawnParticleSafe(dim, "aethelgard:feixiao_muzzle_smoke", blockImpactLoc);
    }

    // 4. Piercing multi-target ray hit detection across the ENTIRE 10-block sightline (never stops at first enemy!)
    const midPoint = {
        x: headLoc.x + viewDir.x * (shotLength * 0.5),
        y: headLoc.y + viewDir.y * (shotLength * 0.5),
        z: headLoc.z + viewDir.z * (shotLength * 0.5)
    };
    let candidates = [];
    try {
        candidates = dim.getEntities({
            location: midPoint,
            maxDistance: shotLength * 0.5 + 5.0,
            excludeTags: ["no_pvp"],
            excludeFamilies: ["damage", "npc"]
        });
    } catch {
        candidates = [];
    }

    const piercedHits = [];
    for (const target of candidates) {
        if (!isValidCombatTarget(player, target)) continue;
        try {
            const capsule = ENTITY_CAPSULE_OVERRIDES[target.typeId] ?? {
                radius: FEIXIAO_SHOT_BASE_HIT_RADIUS,
                height: 1.85
            };
            const res = intersectPiercingRayWithEntity(headLoc, viewDir, shotLength, target.location, capsule);
            if (res.hit) {
                if (blockHit && res.centerAlong > shotLength + 0.15) continue;
                piercedHits.push({ target, t: res.t, hitPoint: res.hitPoint });
            }
        } catch {}
    }

    // Apply piercing crit damage in front-to-back order along the shot line
    piercedHits.sort((a, b) => a.t - b.t);
    const flatMag = Math.hypot(viewDir.x, viewDir.z);
    const kbX = flatMag > 1e-3 ? (viewDir.x / flatMag) * stage.knockbackHoriz : 0;
    const kbZ = flatMag > 1e-3 ? (viewDir.z / flatMag) * stage.knockbackHoriz : 0;

    for (const { target, hitPoint } of piercedHits) {
        try {
            if (applyArmorPiercingHit(player, target, stage.damage)) {
                try { target.applyKnockback({ x: kbX, z: kbZ }, stage.knockbackVert); } catch {}
                const fxLoc = hitPoint ?? { x: target.location.x, y: target.location.y + 1.0, z: target.location.z };
                spawnParticleSafe(dim, "aethelgard:feixiao_pierce_hit", fxLoc);
                spawnParticleSafe(dim, "minecraft:critical_hit_emitter", fxLoc);
            }
        } catch {}
    }

    // 5. Layered heavy gunshot audio + heavy recoil camera shake!
    playSoundAt(dim, "firework.blast", nozzleLoc, { maxDistance: 44, pitch: 0.78 });
    playSoundAt(dim, "mob.blaze.shoot", nozzleLoc, { maxDistance: 36, pitch: 0.68 });
    playSoundAt(dim, "aethelgard.explosion_impact_crack", nozzleLoc, { maxDistance: 44, pitch: 1.48 });
    if (piercedHits.length > 0) {
        playSoundFor(player, "random.orb", { pitch: 1.45, accent: true });
    }
    try { player.runCommand("camerashake add @s " + stage.shakeRot); } catch {}
    try { player.runCommand("camerashake add @s " + stage.shakePos); } catch {}
}

// ========================================================
// COMBO PLAYBACK & UPDATE LOOP
// ========================================================
function playStrike(player, index) {
    const stage = FEIXIAO_COMBO_STAGES[index];
    if (!stage) return;

    const previous = combos.get(player.id);
    let rig = previous?.rig;
    try {
        if (index === 0 || !isEntityValid(rig) || rig.dimension?.id !== player.dimension.id) {
            clearCombo(player.id);
            rig = player.dimension.spawnEntity(FEIXIAO_FX_ID, player.location, { initialRotation: player.getRotation().y });
        }
        rig.setProperty("aethelgard:strike", stage.strike);
    } catch {
        clearCombo(player.id);
        if (rig && rig !== previous?.rig) removeEntitySafe(rig);
        rig = null;
    }

    combos.set(player.id, {
        player,
        rig,
        index,
        start: system.currentTick,
        lastInput: system.currentTick,
        queued: false
    });
    idleGrips.delete(player.id);

    const stopExpression = UNEQUIPPED + " || q.any_animation_finished";
    try {
        player.playAnimation(stage.tpAnim, {
            controller: POSE_CONTROLLER,
            stopExpression,
            blendOutTime: 0
        });
    } catch {}
    try {
        player.playAnimation(stage.fpAnim, {
            controller: FIRST_PERSON_POSE_CONTROLLER,
            players: [player],
            stopExpression: UNEQUIPPED,
            blendOutTime: 0
        });
    } catch {}

    if (stage.swingSound) {
        playSoundAt(player.dimension, stage.swingSound, player.location, {
            maxDistance: 32,
            pitch: stage.swingPitch ?? 1.15
        });
    }
}

function handleAttackInput(player) {
    if (!isEntityValid(player) || activeCasting.has(player.id) || !holdingFeixiaoGunblades(player)) return;
    const combo = combos.get(player.id);
    const decision = resolveComboClick(combo, system.currentTick, FEIXIAO_COMBO_STAGES);
    if (decision.action === "ignore") return;
    if (combo) combo.lastInput = system.currentTick;
    if (decision.action === "buffer") {
        if (combo) combo.queued = true;
        return;
    }
    playStrike(player, decision.nextIndex);
}

export function updateFeixiaoCombos() {
    for (const [id, combo] of combos) {
        const { player, rig, index, start } = combo;
        const stage = FEIXIAO_COMBO_STAGES[index];
        const elapsed = system.currentTick - start;

        if (activeCasting.has(id) || !isEntityValid(player) || !holdingFeixiaoGunblades(player) ||
            elapsed >= stage.lifetime) {
            clearCombo(id, elapsed < stage.lifetime);
            continue;
        }

        if (isEntityValid(rig)) {
            if (rig.dimension.id !== player.dimension.id) {
                removeEntitySafe(rig);
                combo.rig = null;
            } else {
                try {
                    rig.teleport(player.location, { rotation: { x: 0, y: player.getRotation().y } });
                } catch {}
            }
        }

        // Hit 4 chamber-lock mechanical click cue as barrel snaps forward to aim
        if (stage.aimLockTick !== undefined && elapsed === stage.aimLockTick) {
            playSoundAt(player.dimension, "random.click", player.location, { maxDistance: 20, pitch: 1.68 });
        }

        // Apply hit damage & VFX on exact synchronized animation impact tick!
        if (elapsed === stage.hitTick) {
            if (stage.kind === "piercing_shot") {
                firePiercingFinisherShot(player, stage);
            } else {
                applyMeleeStageImpact(player, stage);
            }
        }

        // Execute buffered follow-up combo hit cleanly as soon as the window opens
        if (combo.queued && stage.open !== undefined && elapsed >= stage.open) {
            playStrike(player, index + 1);
        }
    }
}

// ========================================================
// EVENT SUBSCRIPTIONS (STAND-ALONE, ZERO INTERFERENCE WITH CATALYST)
// ========================================================
world.beforeEvents.playerBreakBlock.subscribe((event) => {
    if (event.itemStack?.typeId === FEIXIAO_GUNBLADES || holdingFeixiaoGunblades(event.player)) {
        event.cancel = true;
    }
});

world.beforeEvents.entityHurt.subscribe((event) => {
    const { cause, damagingEntity: attacker } = event.damageSource ?? {};
    if (cause === EntityDamageCause.entityAttack &&
        attacker?.typeId === "minecraft:player" &&
        holdingFeixiaoGunblades(attacker) &&
        !isSkillMeleeHit(attacker, event.hurtEntity)) {
        event.cancel = true;
    }
});

world.afterEvents.playerSwingStart.subscribe(({ player, heldItemStack, swingSource }) => {
    if (heldItemStack?.typeId === FEIXIAO_GUNBLADES && ["Attack", "None", "Mine"].includes(swingSource)) {
        handleAttackInput(player);
    }
});

world.afterEvents.playerStartBreakingBlock.subscribe(({ player }) => {
    if (holdingFeixiaoGunblades(player)) {
        handleAttackInput(player);
    }
});

world.afterEvents.playerHotbarSelectedSlotChange.subscribe(({ player }) => {
    resetFeixiaoDash(player.id);
    clearCombo(player.id);
});

world.afterEvents.playerDimensionChange.subscribe(({ player }) => {
    resetFeixiaoDash(player.id);
    clearCombo(player.id);
});

world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId === "minecraft:player") {
        resetFeixiaoDash(deadEntity.id, true);
        clearCombo(deadEntity.id);
    }
});

world.afterEvents.playerSpawn.subscribe(({ player }) => {
    resetFeixiaoDash(player.id, true);
    clearCombo(player.id);
});

world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    resetFeixiaoDash(playerId, true);
    clearCombo(playerId);
});

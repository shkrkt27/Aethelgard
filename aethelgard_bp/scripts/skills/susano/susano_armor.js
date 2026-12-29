import { isEntityValid } from "../../core/entity_utils.js";
import {
    EnchantmentTypes,
    EntityDamageCause,
    EquipmentSlot,
    ItemLockMode,
    ItemStack,
    system,
    world
} from "@minecraft/server";
import { applySkillMeleeHit, isArmorPiercingHit, isSkillMeleeHit } from "../../core/melee_damage.js";
import { notifySkill, SKILL_NAMES } from "../../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../../core/spell_audio.js";
import { SUSANO_SWORD, SUSANO_TSUKUMO } from "../../core/susano_durability.js";
import { FEIXIAO_GUNBLADES } from "../../weapons/feixiao/feixiao_combat_math.js";

const SUSANO_HELMET = "aethelgard:susano_helmet";
const SUSANO_CHESTPLATE = "aethelgard:susano_chestplate";
const SUSANO_LEGGINGS = "aethelgard:susano_leggings";
const SUSANO_BOOTS = "aethelgard:susano_boots";

const SUSANO_ARMOR_SLOTS = Object.freeze([
    Object.freeze({
        slot: EquipmentSlot.Head,
        typeId: SUSANO_HELMET,
        maxDurability: 814,
        enchantments: Object.freeze([
            Object.freeze({ id: "minecraft:protection", level: 4 }),
            Object.freeze({ id: "minecraft:unbreaking", level: 3 }),
            Object.freeze({ id: "minecraft:respiration", level: 3 }),
            Object.freeze({ id: "minecraft:aqua_affinity", level: 1 }),
            Object.freeze({ id: "minecraft:thorns", level: 3 })
        ])
    }),
    Object.freeze({
        slot: EquipmentSlot.Chest,
        typeId: SUSANO_CHESTPLATE,
        maxDurability: 1184,
        enchantments: Object.freeze([
            Object.freeze({ id: "minecraft:protection", level: 4 }),
            Object.freeze({ id: "minecraft:unbreaking", level: 3 }),
            Object.freeze({ id: "minecraft:thorns", level: 3 })
        ])
    }),
    Object.freeze({
        slot: EquipmentSlot.Legs,
        typeId: SUSANO_LEGGINGS,
        maxDurability: 1110,
        enchantments: Object.freeze([
            Object.freeze({ id: "minecraft:protection", level: 4 }),
            Object.freeze({ id: "minecraft:unbreaking", level: 3 }),
            Object.freeze({ id: "minecraft:swift_sneak", level: 3 }),
            Object.freeze({ id: "minecraft:thorns", level: 3 })
        ])
    }),
    Object.freeze({
        slot: EquipmentSlot.Feet,
        typeId: SUSANO_BOOTS,
        maxDurability: 962,
        enchantments: Object.freeze([
            Object.freeze({ id: "minecraft:protection", level: 4 }),
            Object.freeze({ id: "minecraft:unbreaking", level: 3 }),
            Object.freeze({ id: "minecraft:feather_falling", level: 4 }),
            Object.freeze({ id: "minecraft:depth_strider", level: 3 }),
            Object.freeze({ id: "minecraft:soul_speed", level: 3 }),
            Object.freeze({ id: "minecraft:thorns", level: 3 })
        ])
    })
]);

/** @type {Set<string>} */
const SUSANO_ARMOR_IDS = new Set(SUSANO_ARMOR_SLOTS.map(entry => entry.typeId));

const CHAKRA_AURA_PARTICLE = "aethelgard:susano_chakra_aura";
const ARMOR_SUMMON_PARTICLE = "aethelgard:susano_armor_summon";
const AURA_INTERVAL_TICKS = 2;
const KNOCKBACK_RESIST_PER_PIECE = 0.2; // 80% Knockback Resistance for full 4-piece set (2x Netherite's 40%)
const EXTRA_MITIGATION_PER_PIECE = 0.125; // 50% extra damage mitigation for full 4-piece set (2x Effective HP over Netherite across all armor/Protection damage types)

// Only natural bypass causes (void/suicide/starve/override) skip the 2x armor mitigation.
// All physical, projectile, explosion, fire, lava, magma, fall, lightning, magic, sonic boom,
// freeze, wither, drowning, and environmental hazards receive full 2x Netherite mitigation.
const BYPASS_MITIGATION_CAUSES = new Set(
    [
        EntityDamageCause.void,
        EntityDamageCause.suicide,
        EntityDamageCause.selfDestruct,
        EntityDamageCause.starve,
        EntityDamageCause.override,
        EntityDamageCause.none
    ].filter(Boolean)
);

const ARMOR_WEAR_CAUSES = new Set(
    [
        EntityDamageCause.entityAttack,
        EntityDamageCause.entityExplosion,
        EntityDamageCause.blockExplosion,
        EntityDamageCause.projectile,
        EntityDamageCause.ramAttack,
        EntityDamageCause.maceSmash,
        EntityDamageCause.lightning,
        EntityDamageCause.contact,
        EntityDamageCause.fallingBlock,
        EntityDamageCause.anvil,
        EntityDamageCause.fireworks,
        EntityDamageCause.thorns,
        EntityDamageCause.stalactite,
        EntityDamageCause.stalagmite,
        EntityDamageCause.flyIntoWall,
        EntityDamageCause.fire,
        EntityDamageCause.fireTick,
        EntityDamageCause.lava,
        EntityDamageCause.magma,
        EntityDamageCause.campfire,
        EntityDamageCause.soulCampfire
    ].filter(Boolean)
);

const KNOCKBACK_CAUSES = new Set(
    [
        EntityDamageCause.entityAttack,
        EntityDamageCause.entityExplosion,
        EntityDamageCause.blockExplosion,
        EntityDamageCause.projectile,
        EntityDamageCause.ramAttack,
        EntityDamageCause.maceSmash,
        EntityDamageCause.sonicBoom,
        EntityDamageCause.fireworks,
        EntityDamageCause.lightning,
        EntityDamageCause.charging
    ].filter(Boolean)
);

const NON_PLAYER_EQUIP_SLOTS = [
    EquipmentSlot.Head,
    EquipmentSlot.Chest,
    EquipmentSlot.Legs,
    EquipmentSlot.Feet,
    EquipmentSlot.Mainhand,
    EquipmentSlot.Offhand
].filter(Boolean);

const lastPlayerVelocity = new Map();
const preHurtVelocity = new Map();
const reappliedToughnessHits = new Set();
const pendingMitigatedReapply = new Map();
const pendingArmorWear = new Map();
let scaledProjectileHit;

function getNormalizedGameMode(player) {
    try {
        const mode = typeof player?.getGameMode === "function" ? player.getGameMode() : "";
        return String(mode ?? "").toLowerCase();
    } catch {
        return "";
    }
}

function isCreativeOrSpectator(player) {
    const mode = getNormalizedGameMode(player);
    return mode === "creative" || mode === "spectator";
}

function isSpectator(player) {
    return getNormalizedGameMode(player) === "spectator";
}

export function isSusanoArmorId(typeId) {
    return typeof typeId === "string" && SUSANO_ARMOR_IDS.has(typeId);
}

function applyDefaultEnchantments(item, enchantments) {
    const enchantable = item.getComponent("minecraft:enchantable");
    if (!enchantable) return false;
    let changed = false;
    try {
        if (enchantable.getEnchantment("minecraft:mending")) {
            try {
                enchantable.removeEnchantment("minecraft:mending");
                changed = true;
            } catch {
                const mendingType = EnchantmentTypes.get("minecraft:mending");
                if (mendingType) {
                    enchantable.removeEnchantment(mendingType);
                    changed = true;
                }
            }
        }
    } catch {}
    if (!enchantments?.length) return changed;
    for (const { id, level } of enchantments) {
        try {
            const existing = enchantable.getEnchantment(id);
            if (existing && existing.level >= level) continue;
            const type = EnchantmentTypes.get(id);
            if (type && enchantable.canAddEnchantment({ type, level })) {
                enchantable.addEnchantment({ type, level });
                changed = true;
            }
        } catch {}
    }
    return changed;
}

function createFreshArmorPiece(entry) {
    const piece = new ItemStack(entry.typeId, 1);
    piece.lockMode = ItemLockMode.slot;
    piece.keepOnDeath = true;
    applyDefaultEnchantments(piece, entry.enchantments);
    return piece;
}

export function countSusanoArmorPieces(player) {
    if (!isEntityValid(player)) return 0;
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return 0;
    let count = 0;
    for (const entry of SUSANO_ARMOR_SLOTS) {
        try {
            if (equippable.getEquipment(entry.slot)?.typeId === entry.typeId) count++;
        } catch {
            /* Slot unavailable. */
        }
    }
    return count;
}

export function getSusanoArmorMitigation(player) {
    return countSusanoArmorPieces(player) * EXTRA_MITIGATION_PER_PIECE;
}

function reduceToughnessDamage(damage, reduction) {
    return Math.max(0.05, Math.round(damage * (1 - reduction) * 100) / 100);
}

export function applyTsukumoProjectileDamage(target, damage, attacker) {
    const options = { cause: EntityDamageCause.projectile, damagingEntity: attacker };
    const reduction = target.typeId === "minecraft:player" ? getSusanoArmorMitigation(target) : 0;
    if (!reduction || damage <= 0) return target.applyDamage(damage, options);

    // Scale this hit before sending it to Bedrock so the armor listener cannot defer it.
    const previous = scaledProjectileHit;
    scaledProjectileHit = { targetId: target.id, attackerId: attacker?.id };
    try {
        return target.applyDamage(reduceToughnessDamage(damage, reduction), options);
    } finally {
        scaledProjectileHit = previous;
    }
}

export function hasSusanoArmor(player) {
    if (!isEntityValid(player)) return false;
    const equippable = player.getComponent("minecraft:equippable");
    if (equippable) {
        for (const entry of SUSANO_ARMOR_SLOTS) {
            try {
                if (isSusanoArmorId(equippable.getEquipment(entry.slot)?.typeId)) return true;
            } catch {}
        }
        try {
            if (isSusanoArmorId(equippable.getEquipment(EquipmentSlot.Offhand)?.typeId)) return true;
        } catch {}
    }
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (inventory) {
        for (let slot = 0; slot < inventory.size; slot++) {
            try {
                if (isSusanoArmorId(inventory.getItem(slot)?.typeId)) return true;
            } catch {}
        }
    }
    return false;
}

function backupExistingArmor(player, inventory, itemStack) {
    if (!itemStack) return { ok: true, dropped: false };
    let leftover = itemStack;
    if (inventory) {
        try {
            leftover = inventory.addItem(itemStack);
            if (!leftover) return { ok: true, dropped: false };
        } catch {
            leftover = itemStack;
        }
    }
    try {
        const loc = player.location;
        player.dimension.spawnItem(leftover, { x: loc.x, y: loc.y + 0.5, z: loc.z });
        return { ok: true, dropped: true };
    } catch {
        return { ok: false, dropped: false };
    }
}

function spawnArmorFx(player, isSummon) {
    try {
        const loc = player.location;
        player.dimension.spawnParticle(ARMOR_SUMMON_PARTICLE, { x: loc.x, y: loc.y + 0.15, z: loc.z });
        playSoundAt(player.dimension, isSummon ? "beacon.activate" : "beacon.deactivate", loc, {
            pitch: isSummon ? 1.35 : 1.25
        });
    } catch {
        /* Chunk or audio unavailable. */
    }
}

export function equipSusanoArmorSet(player) {
    if (!isEntityValid(player)) return 0;
    const equippable = player.getComponent("minecraft:equippable");
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!equippable) return 0;

    let equippedCount = 0;
    let movedCount = 0;
    let droppedCount = 0;

    for (const entry of SUSANO_ARMOR_SLOTS) {
        try {
            const existing = equippable.getEquipment(entry.slot);
            const hadNonSusano = !!existing && !isSusanoArmorId(existing.typeId);
            const fresh = createFreshArmorPiece(entry);

            // Replace slot first so a failed setEquipment never duplicates the player's old armor.
            equippable.setEquipment(entry.slot, fresh);
            if (hadNonSusano) {
                const backup = backupExistingArmor(player, inventory, existing);
                if (!backup.ok) {
                    // Roll back immediately so the player's old armor is never lost.
                    try {
                        equippable.setEquipment(entry.slot, existing);
                    } catch {}
                    continue;
                }
                if (backup.dropped) droppedCount++;
                else movedCount++;
            }
            equippedCount++;
        } catch {
            /* Continue equipping remaining slots. */
        }
    }

    if (equippedCount > 0) {
        spawnArmorFx(player, true);
        if (droppedCount > 0 && movedCount > 0) {
            notifySkill(
                player,
                SKILL_NAMES.susano,
                `Moved ${movedCount} of your previous armor pieces to your inventory. Dropped the other ${droppedCount} safely at your feet because your inventory was full.`
            );
        } else if (droppedCount > 0) {
            notifySkill(
                player,
                SKILL_NAMES.susano,
                `Your inventory is full. Safely dropped ${droppedCount} of your previous armor pieces at your feet.`
            );
        } else if (movedCount > 0) {
            notifySkill(
                player,
                SKILL_NAMES.susano,
                `Moved ${movedCount} of your previous armor pieces to your inventory.`
            );
        }
    }

    return equippedCount;
}

export function clearSusanoArmor(player, { fx = false } = {}) {
    if (!isEntityValid(player)) return 0;
    let removedCount = 0;

    const equippable = player.getComponent("minecraft:equippable");
    if (equippable) {
        for (const entry of SUSANO_ARMOR_SLOTS) {
            try {
                const worn = equippable.getEquipment(entry.slot);
                if (isSusanoArmorId(worn?.typeId)) {
                    equippable.setEquipment(entry.slot, undefined);
                    removedCount++;
                }
            } catch {}
        }
        try {
            const offhand = equippable.getEquipment(EquipmentSlot.Offhand);
            if (isSusanoArmorId(offhand?.typeId)) {
                equippable.setEquipment(EquipmentSlot.Offhand, undefined);
                removedCount++;
            }
        } catch {}
    }

    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (inventory) {
        for (let slot = 0; slot < inventory.size; slot++) {
            try {
                const item = inventory.getItem(slot);
                if (isSusanoArmorId(item?.typeId)) {
                    inventory.setItem(slot, undefined);
                    removedCount++;
                }
            } catch {}
        }
    }

    if (fx && removedCount > 0) {
        spawnArmorFx(player, false);
    }

    clearPlayerArmorMaps(player.id);
    return removedCount;
}

function purgeSusanoArmorFromInventory(player, scan = undefined) {
    if (!isEntityValid(player)) return;
    const equippable = player.getComponent("minecraft:equippable");
    if (equippable) {
        try {
            if (isSusanoArmorId(equippable.getEquipment(EquipmentSlot.Offhand)?.typeId)) {
                equippable.setEquipment(EquipmentSlot.Offhand, undefined);
            }
        } catch {}
    }
    const slots = scan?.valid ? scan.armor : undefined;
    if (slots?.length === 0) return;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (inventory) {
        const count = slots?.length ?? inventory.size;
        for (let i = 0; i < count; i++) {
            const slot = slots ? slots[i] : i;
            try {
                if (isSusanoArmorId(inventory.getItem(slot)?.typeId)) {
                    inventory.setItem(slot, undefined);
                }
            } catch {}
        }
    }
}

function purgeContainerBlock(block) {
    if (!block) return;
    try {
        const container = block.getComponent("minecraft:inventory")?.container;
        if (!container) return;
        for (let slot = 0; slot < container.size; slot++) {
            try {
                if (isSusanoArmorId(container.getItem(slot)?.typeId)) {
                    container.setItem(slot, undefined);
                }
            } catch {}
        }
    } catch {}
}

function purgeNonPlayerEntityArmor(entity) {
    if (!isEntityValid(entity) || entity.typeId === "minecraft:player") return;
    try {
        const equippable = entity.getComponent("minecraft:equippable");
        if (equippable) {
            for (const slot of NON_PLAYER_EQUIP_SLOTS) {
                try {
                    if (isSusanoArmorId(equippable.getEquipment(slot)?.typeId)) {
                        equippable.setEquipment(slot, undefined);
                    }
                } catch {}
            }
        }
    } catch {}
    try {
        const container = entity.getComponent("minecraft:inventory")?.container;
        if (container) {
            for (let slot = 0; slot < container.size; slot++) {
                try {
                    if (isSusanoArmorId(container.getItem(slot)?.typeId)) {
                        container.setItem(slot, undefined);
                    }
                } catch {}
            }
        }
    } catch {}
}

export function enforceSusanoArmorProtection(player, tick = 0, scan = undefined) {
    if (!isEntityValid(player)) return 0;
    if (pendingArmorWear.has(player.id) && pendingArmorWear.get(player.id).tick !== system.currentTick) {
        pendingArmorWear.delete(player.id);
    }
    const equippable = player.getComponent("minecraft:equippable");
    let wornCount = 0;

    if (equippable) {
        for (const entry of SUSANO_ARMOR_SLOTS) {
            try {
                const item = equippable.getEquipment(entry.slot);
                if (!item) continue;
                if (item.typeId === entry.typeId) {
                    wornCount++;
                    const needsLock = item.lockMode !== ItemLockMode.slot || !item.keepOnDeath;
                    if (needsLock) {
                        item.lockMode = ItemLockMode.slot;
                        item.keepOnDeath = true;
                    }
                    const needsEnchant = applyDefaultEnchantments(item, entry.enchantments);
                    if (needsLock || needsEnchant) {
                        equippable.setEquipment(entry.slot, item);
                    }
                } else if (isSusanoArmorId(item.typeId)) {
                    equippable.setEquipment(entry.slot, undefined);
                }
            } catch {}
        }
    }

    // Purge any Susano'o Armor piece from regular inventory or offhand to prevent chest/drop/duplication exploits.
    purgeSusanoArmorFromInventory(player, scan);

    if (wornCount > 0) {
        try {
            const vel = player.getVelocity();
            lastPlayerVelocity.set(player.id, { x: vel.x, y: vel.y, z: vel.z });
        } catch {}

        const alive = (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
        if (alive && !isSpectator(player) && tick % AURA_INTERVAL_TICKS === 0) {
            try {
                const loc = player.location;
                player.dimension.spawnParticle(CHAKRA_AURA_PARTICLE, { x: loc.x, y: loc.y + 0.72, z: loc.z });
            } catch {}
        }
    } else {
        lastPlayerVelocity.delete(player.id);
        preHurtVelocity.delete(player.id);
    }

    return wornCount;
}

function purgeSusanoArmorItemEntity(entity) {
    if (!isEntityValid(entity) || entity.typeId !== "minecraft:item") return;
    try {
        const typeId = entity.getComponent("minecraft:item")?.itemStack?.typeId;
        if (isSusanoArmorId(typeId)) {
            try {
                entity.remove();
            } catch {
                try {
                    entity.kill();
                } catch {}
            }
        }
    } catch {}
}

function snapshotArmorWear(player, rawDamage, cause) {
    if (!ARMOR_WEAR_CAUSES.has(cause) || isCreativeOrSpectator(player)) {
        pendingArmorWear.delete(player.id);
        return;
    }
    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return;

    const damages = {};
    let tracked = 0;
    for (const entry of SUSANO_ARMOR_SLOTS) {
        try {
            const item = equippable.getEquipment(entry.slot);
            if (item?.typeId !== entry.typeId) continue;
            const dur = item.getComponent("minecraft:durability");
            if (!dur) continue;
            damages[entry.slot] = dur.damage ?? 0;
            tracked++;
        } catch {}
    }
    if (tracked > 0) {
        pendingArmorWear.set(player.id, {
            tick: system.currentTick || 0,
            rawDamage: Math.max(0, rawDamage),
            damages
        });
    } else {
        pendingArmorWear.delete(player.id);
    }
}

function applyArmorWearFallback(player, eventDamage) {
    const snapshot = pendingArmorWear.get(player.id);
    pendingArmorWear.delete(player.id);
    if (!snapshot || !(eventDamage > 0) || isCreativeOrSpectator(player)) return;
    if (snapshot.tick !== (system.currentTick || 0)) return;

    const equippable = player.getComponent("minecraft:equippable");
    if (!equippable) return;

    // Vanilla Minecraft armor durability formula: max(1, floor(damage / 4)) per piece.
    const wear = Math.max(1, Math.floor(Math.max(snapshot.rawDamage, eventDamage) / 4));
    let brokeAny = false;

    for (const entry of SUSANO_ARMOR_SLOTS) {
        if (!(entry.slot in snapshot.damages)) continue;
        try {
            const item = equippable.getEquipment(entry.slot);
            if (item?.typeId !== entry.typeId) continue;
            const dur = item.getComponent("minecraft:durability");
            if (!dur) continue;

            // If native Bedrock already decremented durability on this hit, do not double-drain.
            if ((dur.damage ?? 0) > snapshot.damages[entry.slot]) continue;

            const unbreakingLevel =
                item.getComponent("minecraft:enchantable")?.getEnchantment("minecraft:unbreaking")?.level ?? 0;
            const lossChance = unbreakingLevel > 0 ? 0.6 + 0.4 / (unbreakingLevel + 1) : 1;
            let appliedWear = 0;
            for (let i = 0; i < wear; i++) {
                if (lossChance >= 1 || Math.random() < lossChance) appliedWear++;
            }
            if (appliedWear <= 0) continue;

            const nextDamage = (dur.damage ?? 0) + appliedWear;
            if (nextDamage >= dur.maxDurability) {
                equippable.setEquipment(entry.slot, undefined);
                brokeAny = true;
            } else {
                dur.damage = nextDamage;
                equippable.setEquipment(entry.slot, item);
            }
        } catch {}
    }

    if (brokeAny) playSoundFor(player, "random.break");
}

function dampenKnockback(player, prevVel, kbResist, sourceLoc) {
    if (!isEntityValid(player)) return true;
    try {
        const now = player.getVelocity();
        const dvx = now.x - prevVel.x;
        const dvy = now.y - prevVel.y;
        const dvz = now.z - prevVel.z;
        const horizMag = Math.hypot(dvx, dvz);
        if (horizMag < 0.06) return false;

        // Guard against false shoves when a player merely slows down during non-knockback hits.
        if (sourceLoc) {
            const loc = player.location;
            const awayX = loc.x - sourceLoc.x;
            const awayZ = loc.z - sourceLoc.z;
            const awayMag = Math.hypot(awayX, awayZ);
            if (awayMag > 0.001) {
                const outward = (dvx * awayX + dvz * awayZ) / awayMag;
                if (outward <= 0.04) return false;
            }
        } else {
            const prevHoriz = Math.hypot(prevVel.x, prevVel.z);
            const nowHoriz = Math.hypot(now.x, now.z);
            const reversed = now.x * prevVel.x + now.z * prevVel.z < -0.005 && nowHoriz >= 0.14;
            if (nowHoriz <= prevHoriz + 0.05 && !reversed) return false;
        }

        // Bedrock's Mob::knockback computes vel_after = 0.5 * now + force.
        // Solve 0.5 * (prev + dv) + force = prev + (1 - kbResist) * dv -> force = 0.5 * prev + (0.5 - kbResist) * dv.
        const clampedResist = Math.max(0, Math.min(0.8, kbResist));
        let forceX = 0.5 * prevVel.x + (0.5 - clampedResist) * dvx;
        let forceZ = 0.5 * prevVel.z + (0.5 - clampedResist) * dvz;
        const forceMag = Math.hypot(forceX, forceZ);
        const maxForce = Math.max(0.6, horizMag + Math.hypot(prevVel.x, prevVel.z));
        if (forceMag > maxForce) {
            const scale = maxForce / forceMag;
            forceX *= scale;
            forceZ *= scale;
        }

        const vertForce = dvy > 0.08 ? Math.max(0, Math.min(0.4, 0.5 * prevVel.y + (0.5 - clampedResist) * dvy)) : 0;
        player.applyKnockback({ x: forceX, z: forceZ }, vertForce);
        if (dvy > 0.08 && clampedResist > 0.5) {
            try {
                // Counter the residual vertical lift above (1 - kbResist) * dvy when client accepts player impulses.
                const extraVertDamp = (clampedResist - 0.5) * dvy;
                if (extraVertDamp > 0.01) player.applyImpulse({ x: 0, y: -extraVertDamp, z: 0 });
            } catch {}
        }
        return true;
    } catch {
        return true;
    }
}

// ========================================================
// EVENT PROTECTIONS & COMBAT ATTRIBUTES
// ========================================================

// 1. Armor Toughness (16 Toughness full set) & Durability Wear Snapshot.
world.beforeEvents.entityHurt.subscribe(event => {
    if (event.cancel) return;
    const player = event.hurtEntity;
    if (player?.typeId !== "minecraft:player") return;
    if (!Number.isFinite(event.damage) || event.damage <= 0) return;

    const cause = event.damageSource?.cause;
    const attacker = event.damageSource?.damagingEntity;

    // Respect custom weapon vanilla attack cancellation regardless of module event subscription order.
    if (cause === EntityDamageCause.entityAttack && attacker?.typeId === "minecraft:player") {
        const held = attacker.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand)?.typeId;
        if (
            (held === SUSANO_SWORD || held === SUSANO_TSUKUMO || held === FEIXIAO_GUNBLADES) &&
            !isSkillMeleeHit(attacker, player)
        )
            return;
    }

    // Respect true armor-piercing weapon finishers (e.g. Feixiao Hit 4 piercing shot).
    if (isArmorPiercingHit(attacker, player)) return;

    const pieces = countSusanoArmorPieces(player);
    if (pieces <= 0) return;

    if (KNOCKBACK_CAUSES.has(cause)) {
        try {
            const vel = player.getVelocity();
            preHurtVelocity.set(player.id, {
                x: vel.x,
                y: vel.y,
                z: vel.z,
                tick: system.currentTick || 0
            });
        } catch {}
    }

    const scaledProjectile =
        cause === EntityDamageCause.projectile &&
        scaledProjectileHit?.targetId === player.id &&
        scaledProjectileHit.attackerId === attacker?.id;
    if (scaledProjectile || reappliedToughnessHits.has(player.id)) {
        snapshotArmorWear(player, event.damage, cause);
        return;
    }

    if (BYPASS_MITIGATION_CAUSES.has(cause)) {
        snapshotArmorWear(player, event.damage, cause);
        return;
    }

    const reduction = pieces * EXTRA_MITIGATION_PER_PIECE;
    const mitigated = reduceToughnessDamage(event.damage, reduction);
    if (mitigated >= event.damage) {
        snapshotArmorWear(player, event.damage, cause);
        return;
    }

    let mutated = false;
    try {
        event.damage = mitigated;
        mutated = Math.abs(event.damage - mitigated) < 0.05;
    } catch {
        mutated = false;
    }
    if (mutated) {
        snapshotArmorWear(player, mitigated, cause);
        return;
    }

    // Fallback if event.damage is read-only: cancel and re-apply mitigated damage next tick with re-entrancy guard.
    event.cancel = true;
    const nowTick = system.currentTick || 0;
    const pendingKey = `${player.id}:${cause}`;
    const existingPending = pendingMitigatedReapply.get(pendingKey);
    if (existingPending && existingPending.tick >= nowTick && existingPending.damage >= mitigated) {
        return;
    }
    const token = { tick: nowTick + 1, damage: mitigated };
    pendingMitigatedReapply.set(pendingKey, token);

    const projectile = event.damageSource?.damagingProjectile;
    const wasSkillHit = cause === EntityDamageCause.entityAttack && isSkillMeleeHit(attacker, player);
    system.run(() => {
        if (pendingMitigatedReapply.get(pendingKey) === token) {
            pendingMitigatedReapply.delete(pendingKey);
        }
        if (!isEntityValid(player) || (player.getComponent("minecraft:health")?.currentValue ?? 0) <= 0) return;
        reappliedToughnessHits.add(player.id);
        try {
            if (wasSkillHit && isEntityValid(attacker)) {
                applySkillMeleeHit(attacker, player, mitigated);
            } else if (isEntityValid(projectile)) {
                // EntityApplyDamageByProjectileOptions does not accept `cause`.
                const projOptions = { damagingProjectile: projectile };
                if (isEntityValid(attacker)) projOptions.damagingEntity = attacker;
                try {
                    player.applyDamage(mitigated, projOptions);
                } catch {
                    const fallbackOptions = { cause };
                    if (isEntityValid(attacker)) fallbackOptions.damagingEntity = attacker;
                    player.applyDamage(mitigated, fallbackOptions);
                }
            } else {
                const options = { cause };
                if (isEntityValid(attacker)) options.damagingEntity = attacker;
                player.applyDamage(mitigated, options);
            }
        } catch {
            /* Target or attacker left dimension. */
        } finally {
            reappliedToughnessHits.delete(player.id);
        }
    });
});

// 2. Durability Wear Fallback & Knockback Resistance (80% full set, 2x Netherite).
world.afterEvents.entityHurt.subscribe(event => {
    const player = event.hurtEntity;
    if (player?.typeId !== "minecraft:player") return;

    applyArmorWearFallback(player, event.damage);

    const cause = event.damageSource?.cause;
    if (!KNOCKBACK_CAUSES.has(cause)) return;

    const pieces = countSusanoArmorPieces(player);
    if (pieces <= 0) return;

    let sourceLoc = null;
    try {
        const proj = event.damageSource?.damagingProjectile;
        const attacker = event.damageSource?.damagingEntity;
        if (isEntityValid(proj)) sourceLoc = { ...proj.location };
        else if (isEntityValid(attacker) && attacker.id !== player.id) sourceLoc = { ...attacker.location };
    } catch {}

    const kbResist = pieces * KNOCKBACK_RESIST_PER_PIECE;
    const nowTick = system.currentTick || 0;
    const snap = preHurtVelocity.get(player.id);
    preHurtVelocity.delete(player.id);
    const prevVel =
        snap && nowTick - snap.tick <= 2
            ? { x: snap.x, y: snap.y, z: snap.z }
            : (lastPlayerVelocity.get(player.id) ?? { x: 0, y: 0, z: 0 });
    if (!dampenKnockback(player, prevVel, kbResist, sourceLoc)) {
        system.run(() => dampenKnockback(player, prevVel, kbResist, sourceLoc));
    }
});

// 4. Anti-Container / Anti-ArmorStand / Anti-Manual-Equip defense-in-depth.
function blockArmorItemInteract(event) {
    if (isSusanoArmorId(event.itemStack?.typeId)) {
        event.cancel = true;
    }
}
world.beforeEvents.playerInteractWithBlock.subscribe(blockArmorItemInteract);
world.beforeEvents.playerInteractWithEntity.subscribe(blockArmorItemInteract);
if (world.beforeEvents.itemUse) {
    world.beforeEvents.itemUse.subscribe(event => {
        if (isSusanoArmorId(event.itemStack?.typeId)) {
            event.cancel = true;
            const source = event.source;
            system.run(() => purgeSusanoArmorFromInventory(source));
        }
    });
}
if (world.afterEvents.playerInteractWithBlock) {
    world.afterEvents.playerInteractWithBlock.subscribe(({ block }) => {
        if (!block) return;
        purgeContainerBlock(block);
        system.run(() => purgeContainerBlock(block));
    });
}
if (world.afterEvents.playerInteractWithEntity) {
    world.afterEvents.playerInteractWithEntity.subscribe(({ target }) => {
        if (!target || target.typeId === "minecraft:player") return;
        purgeNonPlayerEntityArmor(target);
        system.run(() => purgeNonPlayerEntityArmor(target));
    });
}

function clearPlayerArmorMaps(playerId) {
    lastPlayerVelocity.delete(playerId);
    preHurtVelocity.delete(playerId);
    pendingArmorWear.delete(playerId);
    reappliedToughnessHits.delete(playerId);
    const prefix = `${playerId}:`;
    for (const key of pendingMitigatedReapply.keys()) {
        if (key.startsWith(prefix)) pendingMitigatedReapply.delete(key);
    }
}

// 5. Death Cleanup: clear transient combat state and sweep any stray ground drop while keeping equipped armor via keepOnDeath.
world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity?.typeId !== "minecraft:player") return;
    clearPlayerArmorMaps(deadEntity.id);
    let deathDim;
    let deathLoc;
    try {
        deathDim = deadEntity.dimension;
        deathLoc = { ...deadEntity.location };
    } catch {}
    if (deathDim && deathLoc) {
        system.run(() => {
            try {
                for (const itemEntity of deathDim.getEntities({
                    type: "minecraft:item",
                    location: deathLoc,
                    maxDistance: 6
                })) {
                    purgeSusanoArmorItemEntity(itemEntity);
                }
            } catch {}
        });
    }
});

// 6. Leave & Respawn Lifecycle: persist Susano'o Armor across death/rejoin and re-verify slot lock on spawn.
world.afterEvents.playerDimensionChange.subscribe(({ player }) => {
    clearPlayerArmorMaps(player.id);
});
world.afterEvents.playerLeave.subscribe(({ playerId }) => {
    clearPlayerArmorMaps(playerId);
});
world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (!isEntityValid(player)) return;
    enforceSusanoArmorProtection(player, 0);
});

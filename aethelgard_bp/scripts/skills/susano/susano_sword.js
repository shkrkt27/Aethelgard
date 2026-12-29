import { SUSANO_FX, TSUKUMO_FX_ID, TSUKUMO_NEEDLE_ID } from "../../core/helper_entities.js";
import { activeCasting } from "../../core/active_casting.js";
import { CATALYST_ID } from "../../core/catalyst.js";
import { SPELL_COST } from "../../core/mana.js";
import { notifyInsufficientMana, notifySkill, SKILL_NAMES } from "../../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../../core/spell_audio.js";
import {
    EnchantmentTypes,
    EntityDamageCause,
    EquipmentSlot,
    ItemLockMode,
    ItemStack,
    system,
    world
} from "@minecraft/server";
import { applySkillMeleeHit, isSkillMeleeHit } from "../../core/melee_damage.js";
import { removeSpentSusano, SUSANO_SWORD as SWORD, takeSusanoWear } from "../../core/susano_durability.js";
import { clearSusanoArmor, equipSusanoArmorSet, hasSusanoArmor } from "./susano_armor.js";
import { clearTsukumo, grantTsukumo, hasTsukumoOrReserve } from "./susano_tsukumo.js";
import { hasSafeguard } from "../../weapons/feixiao/feixiao_safeguard.js";

export const SUSANOO_COST = SPELL_COST.susano;
const SUSANO_SWORD_ENCHANTMENTS = Object.freeze([
    Object.freeze({ id: "minecraft:sharpness", level: 5 }),
    Object.freeze({ id: "minecraft:looting", level: 3 }),
    Object.freeze({ id: "minecraft:unbreaking", level: 3 }),
    Object.freeze({ id: "minecraft:fire_aspect", level: 2 }),
    Object.freeze({ id: "minecraft:knockback", level: 2 })
]);
const combos = new Map();
const idleGrips = new Set();
const POSE_CONTROLLER = "controller.animation.aethelgard.susano_attack";
const FIRST_PERSON_POSE_CONTROLLER = "controller.animation.aethelgard.susano_first_person";
const UNEQUIPPED = "!q.is_item_name_any('slot.weapon.mainhand', 0, 'aethelgard:susano_sword')";

function applySusanoSwordEnchantments(item) {
    const enchantable = item?.getComponent("minecraft:enchantable");
    if (!enchantable) return false;
    let changed = false;
    for (const { id, level } of SUSANO_SWORD_ENCHANTMENTS) {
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

function ensureSusanoSwordEnchantments(player) {
    try {
        const inventory = player.getComponent("minecraft:inventory")?.container;
        if (!inventory) return;
        for (let slot = 0; slot < inventory.size; slot++) {
            const item = inventory.getItem(slot);
            if (item?.typeId !== SWORD) continue;
            const needsLock = item.lockMode !== ItemLockMode.inventory || !item.keepOnDeath;
            if (needsLock) {
                item.lockMode = ItemLockMode.inventory;
                item.keepOnDeath = true;
            }
            if (applySusanoSwordEnchantments(item) || needsLock) {
                inventory.setItem(slot, item);
            }
        }
    } catch {}
}

export function toggleSusanoSword(player, manaPool) {
    const inventory = player.getComponent("minecraft:inventory")?.container;
    if (!inventory || inventory.getItem(player.selectedSlotIndex)?.typeId !== CATALYST_ID) return;
    const equippable = player.getComponent("minecraft:equippable");
    const offhand = equippable?.getEquipment(EquipmentSlot.Offhand);

    let hasSword = offhand?.typeId === SWORD;
    const emptySlots = [];
    for (let slot = 0; slot < inventory.size; slot++) {
        const stack = inventory.getItem(slot);
        if (stack?.typeId === SWORD) {
            hasSword = true;
        } else if (!stack && emptySlots.length < 2) {
            emptySlots.push(slot);
        }
    }

    const armorActive = hasSusanoArmor(player);
    const tsukumoActive = hasTsukumoOrReserve(player);
    if (hasSword || armorActive || tsukumoActive) {
        for (let slot = 0; slot < inventory.size; slot++) {
            if (inventory.getItem(slot)?.typeId === SWORD) {
                inventory.setItem(slot, undefined);
            }
        }
        if (offhand?.typeId === SWORD) {
            try {
                equippable.setEquipment(EquipmentSlot.Offhand, undefined);
            } catch {}
        }
        clearCombo(player.id);
        clearTsukumo(player);
        clearSusanoArmor(player, { fx: true });
        return;
    }

    function showManaCost() {
        notifyInsufficientMana(player, SKILL_NAMES.susano, SUSANOO_COST);
        playSoundFor(player, "note.bass", { pitch: 0.5 });
    }
    if (manaPool.get(player) < SUSANOO_COST) {
        showManaCost();
        return;
    }
    if (emptySlots.length < 2) {
        notifySkill(player, SKILL_NAMES.susano, "Free two inventory slots for the sword and Tsukumo.");
        return;
    }
    const [swordSlot, tsukumoSlot] = emptySlots;
    const sword = new ItemStack(SWORD, 1);
    sword.lockMode = ItemLockMode.inventory;
    sword.keepOnDeath = true;
    applySusanoSwordEnchantments(sword);
    // Keep the Catalyst selected through payment so unlimited mana still applies.
    inventory.setItem(swordSlot, sword);
    const tsukumoGranted = grantTsukumo(player, tsukumoSlot);
    if (!tsukumoGranted) {
        inventory.setItem(swordSlot, undefined);
        return;
    }
    let paid = false;
    try {
        paid = manaPool.spend(player, SUSANOO_COST);
    } finally {
        if (!paid) {
            inventory.setItem(swordSlot, undefined);
            clearTsukumo(player);
        }
    }
    if (!paid) {
        showManaCost();
        return;
    }
    equipSusanoArmorSet(player);
    if (swordSlot < 9) player.selectedSlotIndex = swordSlot;
}

function holdingSword(player) {
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand)?.typeId === SWORD;
}

export function enforceSusanoLock(player, previousSlot) {
    if (!activeCasting.has(player.id)) return;
    const inventory = player.getComponent("minecraft:inventory")?.container;
    const selected = player.selectedSlotIndex;
    if (inventory?.getItem(selected)?.typeId !== SWORD) return;

    clearCombo(player.id);
    if (
        Number.isInteger(previousSlot) &&
        previousSlot >= 0 &&
        previousSlot < 9 &&
        previousSlot !== selected &&
        inventory.getItem(previousSlot)?.typeId !== SWORD
    ) {
        player.selectedSlotIndex = previousSlot;
        return;
    }

    let fallback = -1;
    for (let offset = 1; offset < 9; offset++) {
        const slot = (selected + offset) % 9;
        const item = inventory.getItem(slot);
        if (item?.typeId === CATALYST_ID) {
            player.selectedSlotIndex = slot;
            return;
        }
        if (fallback === -1 && item?.typeId !== SWORD) fallback = slot;
    }
    if (fallback !== -1) player.selectedSlotIndex = fallback;
}

const EXCLUDED_ENTITIES = [
    "minecraft:item",
    "minecraft:xp_orb",
    "minecraft:armor_stand",
    SUSANO_FX,
    TSUKUMO_FX_ID,
    TSUKUMO_NEEDLE_ID,
    "aethelgard:feixiao_combo_fx",
    "aethelgard:amaterasu_probe",
    "aethelgard:target_mark",
    "aethelgard:ruin_echo",
    "aethelgard:chronos_dial",
    "aethelgard:solar_circle",
    "aethelgard:fire_charge_projectile",
    "aethelgard:gravitation_pull_vfx"
];
const EXCLUDED_OBJECTS = [
    ...EXCLUDED_ENTITIES,
    "minecraft:minecart",
    "minecraft:boat",
    "minecraft:thrown_trident",
    "minecraft:arrow",
    "minecraft:snowball",
    "minecraft:ender_pearl"
];
const FORWARD_CUT = {
    forward: 1.5,
    radius: 4.5,
    excludeTypes: EXCLUDED_OBJECTS,
    stepForward: true,
    shake: "0.15 0.25 positional"
};
const CROSS_CUT = { radius: 7, excludeTypes: EXCLUDED_ENTITIES, stepForward: true, shake: "0.35 0.45 positional" };
const FIRE_CUT = { radius: 7, excludeTypes: EXCLUDED_ENTITIES, stepForward: true, shake: "0.25 0.25 rotational" };
const FIRE_SPIN = { radius: 14, excludeTypes: EXCLUDED_ENTITIES, shake: "0.35 0.35 rotational" };
const MELEE_HEIGHT = 3;
const LIGHTNING_RADIUS = 15;
const LIGHTNING_DAMAGE = 44;
const LIGHTNING_INTERVAL = 4;
const TNT_POWER = 4;
const LIGHTNING_SHAKE_RADIUS = 16;
// 2x Bedrock Netherite Sword (base hit 9 -> 18; enhanced fire slash 20), plus Sharpness / Fire Aspect / Knockback.
const DOUBLE_NETHERITE_HIT = 18;
const DOUBLE_NETHERITE_FIRE_HIT = 20;
const SHARPNESS_PER_LEVEL = 1.25;
const FIRE_ASPECT_SECONDS_PER_LEVEL = 4;
const KNOCKBACK_HORIZ_PER_LEVEL = 0.65;
const KNOCKBACK_VERT_BASE = 0.24;
const KNOCKBACK_VERT_PER_LEVEL = 0.06;
const BURN_SECONDS = 3;
const FIRE_SLASH_PITCH = 0.9;
const SWORD_COMBO_WEAR = 3;
const SWING_OPEN = "aethelgard.susano.swing_open";
const SWING_RETURN = "aethelgard.susano.swing_return";

// Contact and input windows count from the start of each pose.
const STAGES = [
    {
        style: FORWARD_CUT,
        open: 6,
        close: 13,
        restart: 15,
        lifetime: 36,
        poseTicks: 25,
        hitTick: 0,
        damage: DOUBLE_NETHERITE_HIT,
        swingSound: SWING_OPEN
    },
    {
        style: FORWARD_CUT,
        open: 7,
        close: 13,
        restart: 14,
        lifetime: 42,
        poseTicks: 30,
        hitTick: 0,
        damage: DOUBLE_NETHERITE_HIT,
        swingSound: SWING_RETURN
    },
    {
        style: CROSS_CUT,
        open: 9,
        close: 12,
        restart: 15,
        lifetime: 32,
        poseTicks: 23,
        hitTick: 0,
        damage: DOUBLE_NETHERITE_HIT,
        swingSound: SWING_OPEN
    },
    {
        style: FIRE_CUT,
        side: 3,
        bufferFrom: 2,
        open: 14,
        close: 20,
        restart: 23,
        lifetime: 46,
        poseTicks: 39,
        hitTick: 7,
        damage: DOUBLE_NETHERITE_FIRE_HIT,
        burn: BURN_SECONDS,
        firePitch: FIRE_SLASH_PITCH
    },
    {
        style: FIRE_CUT,
        side: -3,
        open: 16,
        close: 20,
        restart: 23,
        lifetime: 46,
        poseTicks: 35,
        hitTick: 7,
        damage: DOUBLE_NETHERITE_FIRE_HIT,
        burn: BURN_SECONDS,
        firePitch: 0.75
    },
    {
        style: FIRE_SPIN,
        bufferFrom: 9,
        open: 17,
        close: 22,
        restart: 24,
        lifetime: 40,
        poseTicks: 32,
        hitTick: 9,
        damage: DOUBLE_NETHERITE_FIRE_HIT,
        burn: BURN_SECONDS,
        firePitch: FIRE_SLASH_PITCH
    },
    { lightningTick: 24, restart: 44, lifetime: 52, poseTicks: 42 }
];

function readSwordCombatBonuses(player, baseDamage, stageBurn) {
    let sharpness = 0;
    let fireAspect = 0;
    let knockback = 0;
    try {
        const held = player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
        if (held?.typeId === SWORD) {
            const enchantable = held.getComponent("minecraft:enchantable");
            if (enchantable) {
                sharpness = enchantable.getEnchantment("minecraft:sharpness")?.level ?? 0;
                fireAspect = enchantable.getEnchantment("minecraft:fire_aspect")?.level ?? 0;
                knockback = enchantable.getEnchantment("minecraft:knockback")?.level ?? 0;
            }
        }
    } catch {}
    let totalDamage = baseDamage;
    try {
        const strength = player.getEffect("strength");
        if (strength) {
            for (let level = 0; level <= strength.amplifier; level++) {
                totalDamage = Math.floor(totalDamage * 1.3 + 1);
            }
        }
        const weakness = player.getEffect("weakness");
        if (weakness) {
            for (let level = 0; level <= weakness.amplifier; level++) {
                totalDamage = Math.max(0, Math.floor(totalDamage * 0.8 - 0.5));
            }
        }
    } catch {}
    totalDamage += sharpness * SHARPNESS_PER_LEVEL;
    const burnSeconds = Math.max(stageBurn ?? 0, fireAspect * FIRE_ASPECT_SECONDS_PER_LEVEL);
    return { totalDamage, burnSeconds, knockback };
}

function applyImpact(player, stage) {
    const { style, side = 0, damage, burn } = stage;
    const { totalDamage, burnSeconds, knockback } = readSwordCombatBonuses(player, damage, burn);
    const origin = player.location;
    const { x: pitch, y: yaw } = player.getRotation();
    const radians = Math.PI / 180;
    const tilt = pitch * radians;
    const heading = yaw * radians;
    const facingX = -Math.sin(heading);
    const facingZ = Math.cos(heading);
    // Match the ground footprint of the slash even when the camera looks straight down.
    const forward = style.forward ?? 0;
    const center = {
        x: origin.x + forward * facingX - side * facingZ,
        y: origin.y,
        z: origin.z + forward * facingZ + side * facingX
    };
    const targets = player.dimension.getEntities({
        location: center,
        maxDistance: Math.hypot(style.radius, MELEE_HEIGHT),
        excludeTags: ["no_pvp"],
        excludeFamilies: ["damage", "npc"],
        excludeTypes: style.excludeTypes
    });
    for (const target of targets) {
        if (target.id === player.id || !target.isValid) continue;
        try {
            const pos = target.location;
            if (
                Math.abs(pos.y - center.y) > MELEE_HEIGHT ||
                (pos.x - center.x) ** 2 + (pos.z - center.z) ** 2 > style.radius ** 2
            )
                continue;
            if (applySkillMeleeHit(player, target, totalDamage)) {
                if (burnSeconds > 0) {
                    try {
                        target.setOnFire(burnSeconds);
                    } catch {}
                }
                if (knockback > 0 && !hasSafeguard(target)) {
                    try {
                        let kbX = pos.x - origin.x;
                        let kbZ = pos.z - origin.z;
                        const kbLen = Math.hypot(kbX, kbZ);
                        if (kbLen > 0.01) {
                            kbX /= kbLen;
                            kbZ /= kbLen;
                        } else {
                            kbX = facingX;
                            kbZ = facingZ;
                        }
                        const horiz = knockback * KNOCKBACK_HORIZ_PER_LEVEL;
                        const vert = KNOCKBACK_VERT_BASE + knockback * KNOCKBACK_VERT_PER_LEVEL;
                        target.applyKnockback({ x: kbX * horiz, z: kbZ * horiz }, vert);
                    } catch {}
                }
            }
        } catch {
            /* Target left or despawned during the pulse. */
        }
    }
    if (style === FIRE_SPIN) {
        const sweep = { x: origin.x, y: origin.y + 0.5, z: origin.z };
        try {
            player.dimension.spawnParticle("aethelgard:susano_fire_spin", sweep);
        } catch {
            /* Chunk unloaded. */
        }
    }
    if (style.stepForward && Math.cos(tilt) > 0.00001) {
        try {
            player.applyKnockback({ x: facingX, z: facingZ }, 0);
        } catch {
            /* Movement can be restricted. */
        }
    }
    try {
        player.runCommand("camerashake add @s " + style.shake);
    } catch {
        /* Optional camera feedback. */
    }
}

function playFireSlashSound(player, pitch) {
    playSoundAt(player.dimension, "mob.blaze.shoot", player.location, { maxDistance: 55, pitch });
}

function playStormOpening(player) {
    playSoundAt(player.dimension, "beacon.deactivate", player.location, { maxDistance: 60, pitch: 0.9 });
}

function shakePlayersNearLightning(dimension, strikes) {
    for (const listener of dimension.getPlayers()) {
        try {
            const pos = listener.location;
            let nearest = Infinity;
            for (const { x, y, z } of strikes) {
                nearest = Math.min(nearest, Math.hypot(pos.x - x, pos.y - y, pos.z - z));
            }
            if (nearest > LIGHTNING_SHAKE_RADIUS) continue;
            const strength = 0.2 + 0.55 * (1 - nearest / LIGHTNING_SHAKE_RADIUS);
            listener.runCommand(`camerashake add @s ${strength.toFixed(3)} 0.45 positional`);
        } catch {
            /* Listener disconnected or respawned. */
        }
    }
}

function canFinishLightning(player, dimension) {
    return (
        player.isValid &&
        player.dimension.id === dimension.id &&
        !activeCasting.has(player.id) &&
        (player.getComponent("minecraft:health")?.currentValue ?? 0) > 0
    );
}

function strikeNativeLightning(player, dimension, impacts) {
    if (!canFinishLightning(player, dimension)) return;
    const strikes = [];
    for (const location of impacts) {
        try {
            dimension.spawnEntity("minecraft:lightning_bolt", location);
            strikes.push(location);
        } catch {
            /* The original strike's chunk may have unloaded. */
        }
    }
    if (!strikes.length) return;
    // Sample the nearest bolt before its blast can displace the listener.
    try {
        shakePlayersNearLightning(dimension, strikes);
    } catch {
        /* Camera feedback is optional. */
    }
    for (const location of strikes) {
        try {
            dimension.createExplosion(location, TNT_POWER, { breaksBlocks: true, causesFire: false });
        } catch {
            /* Other strike locations can still resolve. */
        }
    }
    system.runTimeout(() => {
        if (!canFinishLightning(player, dimension)) return;
        for (const location of strikes) {
            try {
                dimension.spawnEntity("minecraft:lightning_bolt", location);
            } catch {
                /* Chunk unloaded. */
            }
        }
    }, LIGHTNING_INTERVAL);
}

function releaseLightning(player, targetSelector) {
    const targets = targetSelector.getTargetsInRange(player, LIGHTNING_RADIUS);
    if (!targets.length) return;
    const dimension = player.dimension;
    const impacts = [];
    const source = { cause: EntityDamageCause.lightning, damagingEntity: player };
    playSoundAt(dimension, "ambient.weather.thunder", player.location, { pitch: 1.1 });
    for (const mob of targets) {
        if (!mob.isValid) continue;
        // Keep the impact point even if the custom strike kills or moves the mob.
        try {
            const { x, y, z } = mob.location;
            const location = { x, y, z };
            dimension.spawnParticle("aethelgard:susano_lightning", location);
            impacts.push(location);
        } catch {
            /* Its chunk may have unloaded. */
        }
        try {
            targetSelector.ignoreAutomatedDamage(player.id, mob.id);
            mob.applyDamage(LIGHTNING_DAMAGE, source);
        } catch {
            /* The mob may have left the dimension during the strike. */
        }
    }
    if (impacts.length) system.runTimeout(() => strikeNativeLightning(player, dimension, impacts), LIGHTNING_INTERVAL);
}

// The hold clip places the first-person arm and releases third-person hold_on_last_frame poses.
export function updateSusanoGrip(player, mainhand) {
    if (activeCasting.has(player.id) || mainhand?.typeId !== SWORD) {
        idleGrips.delete(player.id);
        return;
    }
    const combo = combos.get(player.id);
    if (combo && system.currentTick - combo.start < STAGES[combo.index].poseTicks) return;
    if (idleGrips.has(player.id)) return;
    try {
        const held = mainhand.getItem();
        if (held && applySusanoSwordEnchantments(held)) mainhand.setItem(held);
    } catch {}
    player.playAnimation("animation.aethelgard.susano.hold", {
        controller: POSE_CONTROLLER,
        stopExpression: UNEQUIPPED,
        blendOutTime: 0
    });
    try {
        player.playAnimation("animation.aethelgard.susano.hold", {
            controller: FIRST_PERSON_POSE_CONTROLLER,
            players: [player],
            stopExpression: UNEQUIPPED,
            blendOutTime: 0
        });
    } catch {
        /* Rendering the local pose is independent of the shared pose controller. */
    }
    idleGrips.add(player.id);
}

function clearCombo(id, resetGrip = true) {
    if (resetGrip) idleGrips.delete(id);
    const combo = combos.get(id);
    combos.delete(id);
    try {
        if (combo?.rig?.isValid) combo.rig.remove();
    } catch {
        /* The transient rig also has a despawn timer if its chunk unloads. */
    }
    if (combo?.spent && combo.player.isValid) {
        try {
            removeSpentSusano(combo.player);
        } catch {
            /* Recover a departing player's spent sword at spawn. */
        }
    }
}

function playStrike(player, index) {
    const previous = combos.get(player.id);
    const stage = STAGES[index];
    let rig = previous?.rig;
    let spent;
    try {
        if (index === 0 || !rig?.isValid) {
            clearCombo(player.id);
            rig = player.dimension.spawnEntity(SUSANO_FX, player.location, { initialRotation: player.getRotation().y });
        }
        spent = takeSusanoWear(player, SWORD_COMBO_WEAR);
    } catch {
        clearCombo(player.id);
        if (rig?.isValid) rig.remove();
        return;
    }
    if (spent === undefined) {
        if (rig.isValid) rig.remove();
        combos.delete(player.id);
        removeSpentSusano(player);
        return;
    }
    const strike = index + 1;
    rig.setProperty("aethelgard:strike", strike);
    combos.set(player.id, {
        player,
        rig,
        index,
        spent,
        start: system.currentTick,
        lastInput: system.currentTick,
        queued: false
    });
    idleGrips.delete(player.id);
    const stopExpression = UNEQUIPPED + " || q.any_animation_finished";
    player.playAnimation("animation.aethelgard.susano.attack" + strike, {
        controller: POSE_CONTROLLER,
        stopExpression,
        blendOutTime: 0
    });
    try {
        player.playAnimation("animation.aethelgard.susano_view.attack" + strike, {
            controller: FIRST_PERSON_POSE_CONTROLLER,
            players: [player],
            stopExpression: UNEQUIPPED,
            blendOutTime: 0
        });
    } catch {
        /* Rendering the local pose is independent of the strike. */
    }
    if (stage.swingSound) playSoundAt(player.dimension, stage.swingSound, player.location, { maxDistance: 36 });
    if (stage.firePitch) playFireSlashSound(player, stage.firePitch);
    if (stage.lightningTick) playStormOpening(player);
    if (stage.hitTick === 0) applyImpact(player, stage);
}

function attack(player) {
    if (activeCasting.has(player.id) || !holdingSword(player)) return;
    const combo = combos.get(player.id);
    if (!combo) return playStrike(player, 0);
    if (combo.spent) return;
    // Mining can report both a swing and a block event for one physical click.
    if (system.currentTick - combo.lastInput <= 1) return;
    combo.lastInput = system.currentTick;
    const stage = STAGES[combo.index];
    const elapsed = system.currentTick - combo.start;
    if (elapsed >= stage.restart) return playStrike(player, 0);
    if (stage.open === undefined || elapsed > stage.close) return;
    if (elapsed >= stage.open) return playStrike(player, combo.index + 1);
    if (elapsed >= (stage.bufferFrom ?? Math.max(2, stage.open - 5))) combo.queued = true;
}

export function updateSusanoCombos(targetSelector) {
    if (!combos.size) return;
    for (const [id, combo] of combos) {
        const { player, rig, index, start } = combo;
        const elapsed = system.currentTick - start;
        const stage = STAGES[index];
        if (
            activeCasting.has(id) ||
            !player.isValid ||
            !rig.isValid ||
            player.dimension.id !== rig.dimension.id ||
            elapsed >= stage.lifetime ||
            !holdingSword(player)
        ) {
            clearCombo(id, elapsed < stage.lifetime);
            continue;
        }
        try {
            rig.teleport(player.location, { rotation: { x: 0, y: player.getRotation().y } });
        } catch {
            clearCombo(id);
            continue;
        }
        if (elapsed > 0 && elapsed === stage.hitTick) applyImpact(player, stage);
        if (elapsed === stage.lightningTick) releaseLightning(player, targetSelector);
        if (combo.queued && elapsed >= stage.open) playStrike(player, index + 1);
    }
}

world.beforeEvents.playerBreakBlock.subscribe(event => {
    if (event.itemStack?.typeId === SWORD || holdingSword(event.player)) event.cancel = true;
});
world.beforeEvents.entityHurt.subscribe(event => {
    const { cause, damagingEntity: attacker } = event.damageSource;
    if (
        cause === EntityDamageCause.entityAttack &&
        attacker?.typeId === "minecraft:player" &&
        holdingSword(attacker) &&
        !isSkillMeleeHit(attacker, event.hurtEntity)
    )
        event.cancel = true;
});
world.afterEvents.playerSpawn.subscribe(({ player }) => {
    if (!combos.get(player.id)?.spent) removeSpentSusano(player);
    ensureSusanoSwordEnchantments(player);
});
system.run(() => {
    for (const player of world.getAllPlayers()) {
        if (!combos.get(player.id)?.spent) removeSpentSusano(player);
        ensureSusanoSwordEnchantments(player);
    }
});

world.afterEvents.playerSwingStart.subscribe(({ player, heldItemStack, swingSource }) => {
    if (heldItemStack?.typeId === SWORD && ["Attack", "None", "Mine"].includes(swingSource)) attack(player);
});
// Some builds expose this extra mining signal. Stable swing events also handle Mine.
world.afterEvents["playerStartBreakingBlock"]?.subscribe(({ player }) => {
    attack(player);
});
world.afterEvents.playerInteractWithBlock.subscribe(({ player, isFirstEvent }) => {
    if (isFirstEvent && !player.isSneaking) attack(player);
});
world.afterEvents.playerHotbarSelectedSlotChange.subscribe(({ player, previousSlotSelected }) => {
    clearCombo(player.id);
    enforceSusanoLock(player, previousSlotSelected);
});
world.afterEvents.playerDimensionChange.subscribe(({ player }) => clearCombo(player.id));
world.afterEvents.entityDie.subscribe(({ deadEntity }) => {
    if (deadEntity.typeId === "minecraft:player") clearCombo(deadEntity.id);
});
world.afterEvents.playerLeave.subscribe(({ playerId }) => clearCombo(playerId));

import { FEIXIAO_GUNBLADES } from "./feixiao_combat_math.js";
import { notifySkill } from "../../core/skill_notifications.js";

export const SAFEGUARD_ARMOR = Object.freeze([
    { slot: "Head", typeId: "aethelgard:safeguard_helmet", defense: 3 },
    { slot: "Chest", typeId: "aethelgard:safeguard_chestplate", defense: 8 },
    { slot: "Legs", typeId: "aethelgard:safeguard_leggings", defense: 6 },
    { slot: "Feet", typeId: "aethelgard:safeguard_boots", defense: 3 }
]);

const PIECES = new Set(SAFEGUARD_ARMOR.map(entry => entry.typeId));
const STORED = "aethelgard:safeguard_original";
const RESISTANCE = "aethelgard:safeguard_resistance";
const REFRESH_TICKS = 100;
const LEVEL = 3; // The amplifier is zero-based.
const IMPACTS = new Set([
    "entityAttack",
    "entityExplosion",
    "blockExplosion",
    "projectile",
    "ramAttack",
    "maceSmash",
    "sonicBoom",
    "fireworks",
    "charging",
    "lightning"
]);

export function hasSafeguard(entity) {
    return (
        entity.typeId === "minecraft:player" &&
        entity.getComponent("minecraft:equippable")?.getEquipment("Mainhand")?.typeId === FEIXIAO_GUNBLADES
    );
}

// Correct the change from this hit only. Never clear movement on a timer:
// a sprint, normal jump, fall or Cyber Dash should continue undisturbed.
function undoImpact(player, snapshot) {
    if (!player.isValid || !hasSafeguard(player) || player.dimension.id !== snapshot.dimension) return true;
    const prev = snapshot.velocity;
    const current = player.getVelocity();
    const x = prev.x - current.x,
        y = prev.y - current.y,
        z = prev.z - current.z;
    if (Math.hypot(x, z) < 0.01 && y > -0.01) return false;
    const p = player.location,
        start = snapshot.location;
    if (Math.hypot(p.x - start.x, p.y - start.y, p.z - start.z) > 2) return true;
    try {
        player.applyImpulse({ x, y, z });
        const v = player.getVelocity();
        if (Math.hypot(v.x - prev.x, v.y - prev.y, v.z - prev.z) < 0.01) return true;
    } catch {
        /* Some clients do not apply player impulses. */
    }
    // Stop residual motion if the player did not accept the counter-impulse.
    if (player.tryTeleport(start, { checkForBlocks: true, keepVelocity: false })) {
        if (Math.hypot(prev.x, prev.y, prev.z) > 0.01) {
            player.applyKnockback({ x: prev.x, z: prev.z }, prev.y);
        }
    }
    return true;
}

// Store the actual stack, including trims, custom data, enchantments and wear.
// No inventory slot or in-memory copy is required to recover it after a reload.
function originalArmor(piece) {
    const expected = piece.getDynamicProperty(STORED);
    if (expected === "") return undefined;
    const original = piece.getComponent("minecraft:inventory")?.container.getItem(0);
    if (expected && original?.typeId !== expected) throw new Error("Stored armor is unavailable");
    return original;
}

function makePiece(api, typeId, previous) {
    const piece = new api.ItemStack(typeId, 1);
    piece.keepOnDeath = true;
    piece.lockMode = api.ItemLockMode.slot;
    piece.getComponent("minecraft:durability").unbreakable = true;
    const enchantable = piece.getComponent("minecraft:enchantable");
    const protection = api.EnchantmentTypes.get("minecraft:protection") ?? api.EnchantmentTypes.get("protection");
    enchantable.addEnchantment({ type: protection, level: 4 });
    piece.setDynamicProperty(STORED, previous?.typeId ?? "");
    if (previous) {
        piece.getComponent("minecraft:inventory").container.setItem(0, previous);
        originalArmor(piece);
    }
    return piece;
}

function equipArmor(api, equipment) {
    const changes = [];
    for (const { slot, typeId } of SAFEGUARD_ARMOR) {
        const equipped = equipment.getEquipmentSlot(slot);
        if (equipped.hasItem() && equipped.typeId === typeId) continue;
        const current = equipment.getEquipment(slot);
        if (PIECES.has(current?.typeId)) throw new Error("Unexpected Safeguard slot");
        changes.push({ slot, current, piece: makePiece(api, typeId, current) });
    }
    // Prepare all replacements first. If Bedrock refuses a slot or strips
    // its stored item, put the old stack back before leaving this tick.
    const applied = [];
    try {
        for (const change of changes) {
            const { slot, current, piece } = change;
            if (!equipment.setEquipment(slot, piece)) throw new Error("Cannot equip " + slot);
            applied.push(change);
            const worn = equipment.getEquipment(slot);
            if (worn?.typeId !== piece.typeId || originalArmor(worn)?.typeId !== current?.typeId) {
                throw new Error("Could not verify " + slot);
            }
        }
    } catch (error) {
        for (const { slot, current } of applied.reverse()) equipment.setEquipment(slot, current);
        throw error;
    }
}

function releaseArmor(equipment) {
    for (const { slot } of SAFEGUARD_ARMOR) {
        const piece = equipment.getEquipment(slot);
        if (!PIECES.has(piece?.typeId)) continue;
        if (!equipment.setEquipment(slot, originalArmor(piece))) throw new Error("Cannot restore " + slot);
    }
}

function infiniteResistance(player, amplifier) {
    try {
        return player.runCommand("effect @s resistance infinite " + amplifier + " true").successCount > 0;
    } catch {
        return false;
    }
}

// Keep ownership on the player so an unload between equipping and releasing
// cannot strand an infinite passive. Renew a short effect if commands are off.
function updateResistance(player, state, now, boundaryActive) {
    const effect = player.getEffect("resistance");
    if (
        effect &&
        effect.amplifier >= LEVEL &&
        (effect.duration < 0 || effect.amplifier > LEVEL || effect.duration > 40 || !state.owned)
    )
        return;
    if (effect && effect.amplifier < LEVEL && !(boundaryActive && effect.amplifier === 0)) {
        state.previous = { amplifier: effect.amplifier, until: effect.duration < 0 ? Infinity : now + effect.duration };
    }
    if (!state.owned) {
        player.setDynamicProperty(RESISTANCE, "infinite");
        state.owned = "infinite";
    }
    if (state.owned === "infinite") {
        if (infiniteResistance(player, LEVEL)) return;
        player.setDynamicProperty(RESISTANCE, "renew");
        state.owned = "renew";
    }
    player.addEffect("resistance", REFRESH_TICKS, { amplifier: LEVEL, showParticles: false });
}

function releaseResistance(player, state, now) {
    if (!state.owned) return;
    const effect = player.getEffect("resistance");
    if (
        effect?.amplifier === LEVEL &&
        (state.owned === "infinite" || (effect.duration >= 0 && effect.duration <= REFRESH_TICKS))
    ) {
        player.removeEffect("resistance");
        if (state.previous?.until > now && !player.getEffect("resistance")) {
            if (state.previous.until === Infinity) infiniteResistance(player, state.previous.amplifier);
            else
                player.addEffect("resistance", state.previous.until - now, {
                    amplifier: state.previous.amplifier,
                    showParticles: false
                });
        }
    }
    player.setDynamicProperty(RESISTANCE, undefined);
    state.owned = false;
    state.previous = undefined;
}

export function createSafeguard(api) {
    const states = new Map();
    const impacts = new Map();

    function beforeHurt({ cancel, hurtEntity: player, damageSource }) {
        if (cancel || !IMPACTS.has(damageSource.cause) || !hasSafeguard(player)) return;
        impacts.set(player.id, {
            velocity: player.getVelocity(),
            location: player.location,
            dimension: player.dimension.id,
            tick: api.system.currentTick,
            cause: damageSource.cause
        });
    }

    function afterHurt({ hurtEntity: player, damageSource }) {
        const snapshot = impacts.get(player.id);
        if (!snapshot) return;
        impacts.delete(player.id);
        if (snapshot.cause !== damageSource.cause || api.system.currentTick - snapshot.tick > 1) return;
        if (!undoImpact(player, snapshot)) {
            // The engine may deliver the velocity change after the hurt callback.
            api.system.run(() => {
                if (player.isValid && api.system.currentTick - snapshot.tick <= 1) undoImpact(player, snapshot);
            });
        }
    }

    function update(player, now, boundaryActive = false) {
        const id = player.id;
        if (impacts.has(id) && now - impacts.get(id).tick > 1) impacts.delete(id);
        let state = states.get(id);
        try {
            const equipment = player.getComponent("minecraft:equippable");
            if (!equipment || player.getComponent("minecraft:health")?.currentValue <= 0) return;
            const holding = equipment.getEquipment("Mainhand")?.typeId === FEIXIAO_GUNBLADES;
            if (!state) {
                state = { owned: player.getDynamicProperty(RESISTANCE) };
                states.set(id, state);
            }
            if (!holding && state.active === false && !state.retry) return;
            if (state.active !== holding) state.retry = 0;
            state.active = holding;
            if (holding) updateResistance(player, state, now, boundaryActive);
            else releaseResistance(player, state, now);
            if (state.retry > now) return;
            if (holding) equipArmor(api, equipment);
            else releaseArmor(equipment);
            state.retry = 0;
            state.warned = false;
        } catch {
            if (!state) return;
            if (!state.warned) {
                notifySkill(player, "Safeguard", "Could not switch armor safely. Retrying.");
                state.warned = true;
            }
            state.retry = now + 20;
        }
    }

    function forget(id) {
        states.delete(id);
        impacts.delete(id);
    }
    return { update, beforeHurt, afterHurt, forget };
}

import { EntityDamageCause } from "@minecraft/server";

// applyDamage dispatches the cancellable hurt event while this hit is in progress.
let currentHit;
let currentPiercingHit;

export function applySkillMeleeHit(attacker, target, damage) {
    if (!attacker || !target) return false;
    const previous = currentHit;
    currentHit = { attackerId: attacker.id, targetId: target.id };
    try {
        return target.applyDamage(damage, { cause: EntityDamageCause.entityAttack, damagingEntity: attacker });
    } finally {
        currentHit = previous;
    }
}

export function isSkillMeleeHit(attacker, target) {
    return (
        !!currentHit &&
        attacker?.id !== undefined &&
        target?.id !== undefined &&
        currentHit.attackerId === attacker.id &&
        currentHit.targetId === target.id
    );
}

export function applyArmorPiercingHit(attacker, target, damage) {
    if (!attacker || !target) return false;
    const previous = currentPiercingHit;
    currentPiercingHit = { attackerId: attacker.id, targetId: target.id };
    try {
        if (EntityDamageCause.sonicBoom) {
            return target.applyDamage(damage, { cause: EntityDamageCause.sonicBoom, damagingEntity: attacker });
        }
        return target.applyDamage(damage, { cause: EntityDamageCause.magic, damagingEntity: attacker });
    } catch {
        try {
            return target.applyDamage(damage, { cause: EntityDamageCause.magic, damagingEntity: attacker });
        } catch {
            return applySkillMeleeHit(attacker, target, damage);
        }
    } finally {
        currentPiercingHit = previous;
    }
}

export function isArmorPiercingHit(attacker, target) {
    return (
        !!currentPiercingHit &&
        attacker?.id !== undefined &&
        target?.id !== undefined &&
        currentPiercingHit.attackerId === attacker.id &&
        currentPiercingHit.targetId === target.id
    );
}

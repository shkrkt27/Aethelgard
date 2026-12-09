import { EntityDamageCause } from "@minecraft/server";

// applyDamage dispatches the cancellable hurt event while this hit is in progress.
let currentHit;

export function applySkillMeleeHit(attacker, target, damage) {
    const previous = currentHit;
    currentHit = { attackerId: attacker.id, targetId: target.id };
    try {
        return target.applyDamage(damage, { cause: EntityDamageCause.entityAttack, damagingEntity: attacker });
    } finally {
        currentHit = previous;
    }
}

export function isSkillMeleeHit(attacker, target) {
    return currentHit?.attackerId === attacker.id && currentHit.targetId === target.id;
}

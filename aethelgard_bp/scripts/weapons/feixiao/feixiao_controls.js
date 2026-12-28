// Both item use and direct interactions can report the same press. Record it
// once and resolve it on a writable tick, preserving the original crouch state.
export function createTempestControls(runtime, waraxe, irontalon, passingTempest, heavenBinds) {
    const skills = [waraxe, irontalon, passingTempest, heavenBinds];
    const pending = new Map();

    function use(player, target) {
        const id = player.id;
        const followUp = heavenBinds.isActive(id);
        if ((runtime.activeCasting.has(id) && !followUp) || runtime.blocked(id)) return;
        const first = pending.get(id);
        if (first && !target) return;
        const strike = first?.strike ?? (player.isSneaking ? irontalon : waraxe);
        // Snapshot aim on press. A direct interaction from the same click takes priority.
        if (strike === irontalon || followUp) target = strike.aimedEnemy(player, target);
        pending.set(id, { player, strike, target, dimension: first?.dimension ?? player.dimension.id });
    }

    function attack(player, now) {
        if (pending.has(player.id) || runtime.activeCasting.has(player.id)) return;
        // A crouched swing is reserved for Passing Tempest, even during cooldown.
        if (player.isSneaking) return passingTempest.cast(player, now);
        runtime.combo(player);
    }

    function update(now) {
        for (const skill of skills) skill.update(now);
        if (!pending.size) return;
        for (const [id, input] of pending) {
            const { player, strike, target, dimension } = input;
            const skill = strike === irontalon && !target ? heavenBinds : strike;
            pending.delete(id);
            try {
                if (player.dimension.id !== dimension) continue;
                if (heavenBinds.isActive(id)) {
                    // A fresh aimed attack can use the reset immediately.
                    if (!target) continue;
                    heavenBinds.cancel(id);
                }
                skill.cast(player, now, target);
            } catch {
                /* The player or target may have unloaded since the input. */
            }
        }
    }

    function cancel(id) {
        pending.delete(id);
        for (const skill of skills) skill.cancel(id);
    }

    return {
        use,
        attack,
        update,
        cancel,
        isActive: id =>
            waraxe.isActive(id) || irontalon.isActive(id) || passingTempest.isActive(id) || heavenBinds.isActive(id),
        hud: (id, now) =>
            waraxe.hud(id, now) +
            " §7| " +
            irontalon.hud(id, now) +
            " §7| " +
            passingTempest.hud(id, now) +
            " §7| " +
            heavenBinds.hud(id, now) +
            "§r"
    };
}

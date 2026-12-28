export const SKILL_NAMES = Object.freeze({
    fireCharge: "Fire Charge",
    explosion: "Explosion",
    absoluteBoundary: "Absolute Boundary",
    solarBeam: "Solar Beam",
    echoesOfRuin: "Echoes of Ruin",
    amaterasu: "Amaterasu",
    chronosStasis: "Chronos Stasis",
    gravitationPull: "Gravitation Pull",
    astralTeleport: "Astral Teleport",
    susano: "Susano'o"
});

export function notifySkill(player, skillName, message) {
    try {
        player.sendMessage(`§c[${skillName}] ${message}§r`);
    } catch {
        /* A departing player may no longer be able to receive messages. */
    }
}

export function notifyInsufficientMana(player, skillName, cost) {
    notifySkill(player, skillName, `Not enough mana. Requires ${cost} mana.`);
}

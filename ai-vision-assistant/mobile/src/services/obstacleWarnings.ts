export type ObstacleWarning = {
  id: string;
  kind: 'closed_door' | 'wall';
  uncertain: boolean;
};

export function obstacleMessage(warning: ObstacleWarning, language: 'en' | 'ar'): string {
  if (language === 'ar') {
    if (warning.kind === 'closed_door') {
      return warning.uncertain ? 'دير بالك! ممكن يكون في باب مسكّر قدّامك.' : 'دير بالك! في باب مسكّر قدّامك.';
    }
    return warning.uncertain ? 'دير بالك! ممكن يكون في حيط قدّامك.' : 'دير بالك! في حيط قدّامك.';
  }
  if (warning.kind === 'closed_door') {
    return warning.uncertain ? 'Careful! There may be a closed door ahead.' : 'Careful! There is a closed door ahead.';
  }
  return warning.uncertain ? 'Careful! There may be a wall ahead.' : 'Careful! There is a wall ahead.';
}

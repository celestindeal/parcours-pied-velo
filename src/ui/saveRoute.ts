/** Enregistrement d'un parcours dans « Mes parcours », pour pouvoir le refaire. */
import type { LatLon } from '../core/geo';
import { routeName, type Route } from '../core/route';
import { sameRoute } from '../core/session';
import { listFavorites, newId, saveFavorite } from '../storage/library';
import { requestPersistentStorage } from './device';
import { promptDialog, toast } from './dom';

export async function isSaved(route: Route): Promise<boolean> {
  try {
    return (await listFavorites()).some((f) => sameRoute(f.route, route));
  } catch {
    return false;
  }
}

/** Demande un nom puis enregistre. Renvoie `true` si le parcours est dans les favoris à la fin. */
export async function saveRoute(route: Route, start: LatLon): Promise<boolean> {
  if (await isSaved(route)) {
    toast('Ce parcours est déjà dans tes favoris.');
    return true;
  }
  const suggested = routeName(route);
  const name = await promptDialog('Enregistrer ce parcours', 'Nom du parcours', suggested, 'Enregistrer');
  if (name === null) return false;
  try {
    await saveFavorite({ id: newId(), name: name || suggested, createdAt: Date.now(), route, start: { lat: start.lat, lon: start.lon } });
  } catch {
    toast('Impossible d’enregistrer le parcours (stockage plein ?).', 'error');
    return false;
  }
  requestPersistentStorage();
  toast('⭐ Enregistré dans « Mes parcours », onglet Favoris.');
  return true;
}

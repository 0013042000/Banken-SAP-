import { useEffect, useState } from 'react';
import { turnFor, type Hold, type Turn } from './hold';

const read = (hold: Hold): Turn => turnFor(hold, window.innerWidth, window.innerHeight);

/** Aktuelle Drehung des Bilds; folgt Größenänderungen des Fensters (Handy gedreht, Leisten ein- und ausgeblendet). */
export const useTurn = (hold: Hold): Turn => {
  const [turn, setTurn] = useState<Turn>(() => read(hold));
  useEffect(() => {
    const update = (): void => setTurn(read(hold));
    update();
    window.addEventListener('resize', update);
    return (): void => window.removeEventListener('resize', update);
  }, [hold]);
  return turn;
};

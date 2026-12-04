"""The rules of the F4IR table games, one module per game: recompute(proof, trace=None) and compare(recorded, computed)."""
from . import blackjack, roulette, baccarat, baccarat_pro, texasholdem, jacksorbetter, craps

GAMES = {"blackjack": blackjack, "roulette": roulette, "baccarat": baccarat, "baccarat-pro": baccarat_pro,
         "texasholdem": texasholdem, "jacksorbetter": jacksorbetter, "craps": craps}

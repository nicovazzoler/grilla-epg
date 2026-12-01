"""armar(): lo que el lector marcó le gana a lo que trae el diccionario o propone el modelo."""
import datetime as dt
import pytest
from procesar import armar, ejemplos_para


def leido(tipo):
    inicio = dt.datetime(2026, 11, 23, 6)
    return {'filas': [{'ref': 'fila 1', 'inicio': inicio, 'crudo': 'X', 'tipo': tipo, 'ciclo': None, 'datos': {}}],
            'cierre': inicio + dt.timedelta(hours=2), 'etiqueta': 'Señal'}


@pytest.mark.parametrize('lector, diccionario, queda', [
    ('pelicula', 'programa', 'pelicula'),   # el año o el ciclo de la grilla dicen película: no se pierde
    ('evento', 'pelicula', 'evento'),
    (None, 'evento', 'evento'),             # el lector no supo: vale el diccionario
    (None, 'programa', None),
    ('pelicula', None, 'pelicula'),
])
def test_el_tipo_del_lector_manda(lector, diccionario, queda):
    reparto = {'TIT PRINC': 'X', **({'TIPO': diccionario} if diccionario else {})}
    filas, _ = armar('telemundo', leido(lector), {'X': reparto}, set(), False)
    assert filas[0]['tipo'] == queda


def test_los_ejemplos_son_los_mas_parecidos():
    diccionario = {f'PROGRAMA {i}': f'Programa {i}' for i in range(100)} | {'MUQILING': 'Muqiling'}
    assert 'MUQILING' in ejemplos_para(['MUQLING'], diccionario, cuantos=5)


def test_cada_nombre_nuevo_tiene_su_ejemplo():
    diccionario = {f'ZORRO {c}': 'Zorro' for c in 'ABCDEFGH'} | {'BOB ESPONJA': 'Bob Esponja'}
    ejemplos = ejemplos_para(['ZORRO A', 'BOB ESPONJ'], diccionario, cuantos=3)
    assert 'BOB ESPONJA' in ejemplos and len(ejemplos) == 3

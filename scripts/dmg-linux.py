#!/usr/bin/env python3
"""Crea en Linux el .dmg del Mac: una ventana con DocuBox y la carpeta Applications para arrastrarlo.

  dmg-linux.py <DocuBox.app> <salida.dmg> <programa dmg de libdmg-hfsplus>

Mismo método que usa Bitcoin Core: un disco ISO (con enlaces y permisos) convertido a .dmg.
Necesita xorriso y el paquete de Python «ds_store».
"""
import os, shutil, subprocess, sys, tempfile
from ds_store import DSStore

app, salida, dmg = (os.path.abspath(x) for x in sys.argv[1:4])
nombre = os.path.basename(app)
with tempfile.TemporaryDirectory(dir=os.path.dirname(salida)) as tmp:
    disco = os.path.join(tmp, 'disco')
    os.mkdir(disco)
    subprocess.run(['cp', '-a', app, disco], check=True)
    os.symlink('/Applications', os.path.join(disco, 'Applications'))
    # cómo se ve la ventana: dos iconos grandes, uno al lado del otro
    with DSStore.open(os.path.join(disco, '.DS_Store'), 'w+') as d:
        d['.']['bwsp'] = {'ShowStatusBar': False, 'ShowPathbar': False, 'ShowTabView': False, 'ShowToolbar': False,
                          'ShowSidebar': False, 'ContainerShowSidebar': False, 'SidebarWidth': 0,
                          'WindowBounds': '{{300, 200}, {540, 380}}'}
        d['.']['icvp'] = {'viewOptionsVersion': 1, 'backgroundType': 0, 'backgroundColorRed': 1.0, 'backgroundColorGreen': 1.0,
                          'backgroundColorBlue': 1.0, 'gridOffsetX': 0.0, 'gridOffsetY': 0.0, 'gridSpacing': 100.0,
                          'arrangeBy': 'none', 'showIconPreview': False, 'showItemInfo': False, 'labelOnBottom': True,
                          'textSize': 13.0, 'iconSize': 110.0, 'scrollPositionX': 0.0, 'scrollPositionY': 0.0}
        d['.']['vSrn'] = ('long', 1)
        d['.']['icvl'] = (b'type', b'icnv')
        d[nombre]['Iloc'] = (140, 160)
        d['Applications']['Iloc'] = (400, 160)
    iso = os.path.join(tmp, 'disco.iso')
    subprocess.run(['xorriso', '-as', 'mkisofs', '-quiet', '-D', '-l', '-V', 'DocuBox', '-no-pad', '-r', '-dir-mode', '0755', '-o', iso, disco], check=True)
    if os.path.exists(salida): os.remove(salida)
    subprocess.run([dmg, iso, salida], check=True, stdout=subprocess.DEVNULL)
print(os.path.basename(salida), os.path.getsize(salida) // 2**20, 'MB')

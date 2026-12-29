<div align="center">

<h1>DUO</h1>
<h3>Detailing Unknown Objects via Active Mapping on Online Gaussian Splatting</h3>

<p>
<a href="https://scholar.google.com/citations?user=2Ue63RsAAAAJ">Valerio Spagnoli</a> ·
<a href="https://lderebotti.github.io/">Lorenzo De Rebotti</a> ·
<a href="https://emanuelegiacomini.github.io/">Emanuele Giacomini</a> ·
<a href="https://sites.google.com/dis.uniroma1.it/grisetti/home">Giorgio Grisetti</a> ·
<a href="https://digiamm.github.io/">Luca Di Giammarino</a>
<br>
<em>Sapienza University of Rome, <a href="https://www.rvp-group.net/">RVP-Group</a></em>
</p>

<p>
<a href="https://www.uniroma1.it/"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/logo_sapienza_white.png"><img src="https://rvp-group.github.io/duo-detailing-unknown-objects/static/images/logo_sapienza.webp" alt="Sapienza University of Rome" height="56"></picture></a>
&nbsp;&nbsp;&nbsp;
<a href="https://www.rvp-group.net/"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/logo_rvp_dark.png"><img src="https://rvp-group.github.io/duo-detailing-unknown-objects/static/images/logo_rvp.webp" alt="RVP-Group" height="46"></picture></a>
</p>

<p>
<a href="https://rvp-group.github.io/duo-detailing-unknown-objects/"><img src="assets/button_project.svg" alt="Project Page" height="32"></a>&nbsp;
<a href="https://arxiv.org/pdf/2612.14840"><img src="assets/button_paper.svg" alt="Paper" height="32"></a>&nbsp;
<a href="https://arxiv.org/abs/2612.14840"><img src="assets/button_arxiv.svg" alt="arXiv" height="32"></a>
</p>

</div>

<p align="center"><img src="assets/teaser.jpg" alt="DUO's final map of a Replica room, cut on a slant into colour, semantics, depth and normals." width="100%"></p>

> **TL;DR** DUO moves a camera through an unknown environment on a semantic 3D Gaussian Splatting map built online, and keeps seeking closer views and new directions on each object until it is reconstructed in detail, without sacrificing the rest of the scene.

## Abstract

Active mapping decides how a camera should move to reconstruct an unknown environment with a limited number of views. Existing methods value all the surfaces of the environment in the same way and end the flight regardless of how well the details of the scene and its objects have been observed. A flight can thus end with the environment covered and its objects still coarse or under-reconstructed. We propose DUO, an object-centric active mapping framework that maps the objects in detail without sacrificing the quality of the environment. DUO plans on a semantic 3D Gaussian Splatting map optimized online from the RGB-D frames. The object classes stored in this map guide the choice of the next best view. Unlike the surface coverage gain, which values a surface only until it is first observed, we value what a view still adds to each object, so the camera keeps seeking closer views and new directions until the object is complete. The quality reached on each class also decides when the flight ends. Since existing protocols evaluate unknown environments only as a whole, we also propose an object-level protocol with dedicated test views around each object. On Replica and Matterport3D, DUO reconstructs scenes and objects better than state-of-the-art active semantic mapping systems, with a fraction of their views. Code and test views will be released upon acceptance.

## Method

At each pose, the RGB-D frame and the classes of a 2D segmenter update an online semantic 3D Gaussian Splatting map, while the depth alone updates a voxel planning state that records which space is free, occupied or unknown, and from which distances and directions each surface has been seen. Three signals value what a new view would still add: Discovery (looking into unknown space), Coverage (seeing surfaces from new directions) and Objects (closer views and new directions on the classes not yet complete). The signals are painted on the Gaussians and rendered from every reachable pose, and a beam search picks the next view. Once every object class is complete, the flight stops and a final optimization refines the map.

<img src="https://rvp-group.github.io/duo-detailing-unknown-objects/static/images/overview_hi.webp" alt="DUO's pipeline: the observation updates the online semantic Gaussian map and the planning state; the planning state's signals are painted on the Gaussians and rendered from candidate poses to select the next view; after the flight, the final map is refined." width="100%">

## Citation

```bibtex
@article{spagnoli2026duo,
  title   = {{DUO}: Detailing Unknown Objects via Active Mapping on Online Gaussian Splatting},
  author  = {Spagnoli, Valerio and De Rebotti, Lorenzo and Giacomini, Emanuele and
             Grisetti, Giorgio and Di Giammarino, Luca},
  journal = {arXiv preprint arXiv:2612.14840},
  year    = {2026}
}
```

## Acknowledgments

We thank the authors of [ActiveSGM](https://github.com/lly00412/ActiveSGM), [MAGICIAN](https://github.com/shiyao-li/MAGICIAN), [gsplat](https://github.com/nerfstudio-project/gsplat), and [OneFormer](https://github.com/SHI-Labs/OneFormer) for releasing their code.

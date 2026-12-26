# khayal-mesh-lab

I built [Khayal](https://khayallab.com), a browser tool that turns Cairene mashrabiya
lattice patterns into things you can 3D print: pendants, earrings, rings, coasters, speaker grilles and lamp shades.
Khayal does all of its geometry in the browser. It generates the pattern, offsets and merges it in 2D, then
extrudes and bends it into a 3D mesh you can download as an STL.

The browser preview only tells you a part looks right, not that it will print. So I wanted a way to check
every mesh Khayal makes, and to find out whether a model could predict how a design comes out from its
settings alone. That's what this repo is.

![wall thickness](results/fig_thickness.png)

## How it works

Khayal's geometry kernel is one JavaScript block inside its page. `generator/extract_kernel.mjs` copies it out
so it can run in Node, and `generator/export.mjs` uses it to batch-export designs as binary STL files, along with
what Khayal itself reports about each one (number of openings, estimated weight, bar width).

The Python side (`khayal_mesh/`) loads those meshes with trimesh and Open3D and measures them. `validate.py`
checks that a mesh is a proper closed solid. That means no gaps in the surface, no edge shared by more than two
triangles, and triangles that all face outward. It also computes the Euler characteristic and genus, and checks
Gauss–Bonnet (the angle defects at the vertices have to add up to 2π times the Euler characteristic).
`analyze.py` measures volume, weight in different materials, overhangs, and wall thickness. For thickness I cast
rays inward from points sampled on the surface, using Open3D's raycasting scene. `dataset.py` and `surrogate.py`
generate random designs and train the models.

## What I found

I ran all 7 of Khayal's templates through the checks (`scripts/gallery_report.py`, full table in
`results/gallery.md`). Every mesh came out watertight and consistently oriented, with no non-manifold edges.
The check I like most is the genus. A lattice plate with 69 openings should be a solid with 69 tunnels through
it, so its genus should be 69, and it was. Genus matched Khayal's own count of openings on all 7 templates. That
is an independent way of confirming that no opening was lost or added when the 2D pattern became a 3D mesh.

The measured thinnest wall matched the bar width Khayal was designing for, within 2% on every template.
Khayal's weight estimate (area times thickness) turned out to be exact for flat parts. It underestimates the
domed ring by 38%, because the dome adds material the 2D estimate doesn't see.

The one real defect was in the parts Khayal wraps into a cylinder. Open3D found self-intersecting faces where
the two ends of the flat pattern meet: 58 pairs on the ring and 172 on the lamp shade, all of the lamp's
within 1.5° of the seam. Flat parts had none. The cause is that each end of a wrapped part got its own wall,
and the two walls ended up on top of each other. I'm fixing that in Khayal by welding the two ends into one
closed band.

Decimating every mesh to half its triangles with Open3D kept all of them watertight, with a mean surface error
of 0.056 mm or less.

Then I generated 600 random pendant designs (`scripts/build_dataset.py`). Exporting them took 99 seconds and
measuring them 34. All 600 were watertight and genus matched openings on every one. 10 of them (1.7%) had two
to four zero-area sliver triangles left over from extrusion, which is why I report 98.3% as fully clean.

## Predicting designs from their settings

Generating and measuring a real mesh takes about 160 ms. I trained scikit-learn models on the 600 pendants
to predict the results straight from Khayal's sliders (`scripts/train_surrogate.py`, 80/20 split, 5-fold
cross-validation to pick the model):

| What it predicts | Model | Test R² | Test error (MAE) |
|---|---|---|---|
| Weight in sterling silver | gradient boosting | 0.968 | 0.16 g |
| Fraction of the pendant that's open | gradient boosting | 0.968 | 0.020 |
| Number of openings | random forest | 0.882 | 3.8 |
| Thinnest wall | gradient boosting | 0.799 | 0.006 mm |

Two extra features helped more than switching models did: bar width in millimetres, and how many pattern
repeats fit in a square centimetre. With them, cross-validated R² for the thinnest wall went from 0.84 to 0.94.

A prediction takes about 0.14 ms, so roughly 1,100 times faster than building the mesh. That makes it practical
to search. I asked for a 4 g sterling silver pendant with walls of at least 0.6 mm and at least 40 openings,
and let the models search 50,000 random designs. To stay on the safe side, each constraint was tightened by
that model's cross-validation error. Then I built the two best designs from each pattern family as real meshes
and measured them. All 10 met every constraint, and their weight was off from 4 g by 3.8% on average
(8.6% at worst).

![predicted vs measured](results/fig_surrogate_pred_vs_actual.png)

## Will it print?

The same checks work on any STL file, not just Khayal's, so I turned them into a small web app. You choose a file,
a material and the thinnest wall your printer or print service allows. It tells you:

- whether the surface has holes, or triangles facing the wrong way
- where the walls are too thin, marked in red on a 3D view
- whether surfaces pass through each other (up to 30,000 triangles)
- the size, the volume, and the weight if the part is solid

Khayal's own default pendant, earring and ring have walls near 0.6 mm. Sculpteo asks for 0.8 mm in silver and
brass, so those designs need thicker bars before they can be cast there.

To try it on your own computer, with no AWS account:

```bash
.venv/bin/python -m checker.local     # then open http://localhost:8000
```

### How it runs on AWS

The browser sends the file straight to S3, because Lambda only accepts about 6 MB in a request. The upload form
works for one file, up to 25 MB, for five minutes. A Lambda function, packaged as a Docker image, then reads the
file and checks it. Uploads are deleted automatically after about a day. `template.yaml` describes all of it.

GitHub Actions runs the tests, builds the image and checks a file in the running container on every push.

To put it online:

1. In the AWS console, open CloudFormation and create a stack from `aws/setup.yaml`. It lets this repository deploy,
   without storing any AWS keys in GitHub, and emails you if the month's bill passes $5.
2. In this repository's settings, add two Actions variables: `AWS_ROLE_ARN` (from the stack's Outputs) and `AWS_REGION`.
3. Run the Deploy workflow from the Actions tab. Its last step prints the address.
4. Build the page for Khayal's site: `python scripts/build_page.py ADDRESS path/to/khayal/check/index.html`.

### What it can miss

Thickness comes from 20,000 sample points, so a very small thin spot can slip through. Open3D can miss crossing
surfaces whose edges line up exactly. The minimum walls are common starting points, so check your own service's.

## Accounts

[Khayal's website](https://khayallab.com) is in `site/`. It works without an account; people who sign up can save
designs and open them on another device.

- **Sign-in:** Amazon Cognito, with an email code to confirm the address. After that people can use a password or a
  passkey (fingerprint, face or device PIN). The screens are Khayal's own, in English and Arabic.
- **Saved designs:** a small Lambda function in `accounts/` and a DynamoDB table. API Gateway checks the sign-in token
  before the function runs, and the function only ever reads the rows of the person in that token.
- **Limits:** 100 designs per person and 100 KB per design. Deleting an account deletes its designs too.

After each deploy, `scripts/try_accounts.py` signs in as a temporary user, saves, reads and deletes a design, and
removes the user.

## Running it

You need Python 3.12 and Node 18 or newer. I pinned Open3D to 0.19 because the 0.20 macOS wheel wants
Homebrew's libusb.

```bash
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
(cd generator && npm install)
node generator/extract_kernel.mjs path/to/khayal/index.html   # refresh the kernel from Khayal
.venv/bin/python scripts/gallery_report.py
.venv/bin/python scripts/build_dataset.py --n 600
.venv/bin/python scripts/train_surrogate.py --target-mass 4.0 --min-bar 0.6 --min-openings 40
.venv/bin/python scripts/make_figures.py
.venv/bin/python -m pytest -q
```

The tests check genus on shapes where I know the answer (a box, a sphere, a torus, a plate with two holes),
Gauss–Bonnet, that an open mesh gets rejected, thickness on a plate of known size, the weight conversion,
decimation error, and one full Khayal pendant from export to measurement.

## Things to know

Ray-cast thickness reads too thin where a ray leaves the part at a grazing angle, near rims and convex edges.
Before I filtered those hits out, the ring's thinnest 1% read 0.17 mm. After throwing away hits where the
surface faces the ray at a cosine below 0.5, it reads 0.587 mm, against 0.591 mm designed.

The models only know pendants. Other templates would need their own training data.

Once the seam fix lands in Khayal, a wrapped part becomes one closed band. Its genus will then be its openings,
plus one for the hole down the middle of the band, plus any openings that straddle the seam (Khayal's 2D count
sees each of those as two notches, one at each end). The gallery check will need to expect that.

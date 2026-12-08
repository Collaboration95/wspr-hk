# Deploying Sollu

Sollu is deployed as a single `linux/amd64` Docker container (port 3000) in **Mumbai (`ap-south-1`)** behind an **Amazon CloudFront** HTTPS distribution with all edge locations enabled (`PriceClass_All`, including Mumbai, Chennai, Bangalore, Hyderabad, and New Delhi).

## Architecture

- **Compute:** Amazon Lightsail Linux instance `sollu` (`micro_3_1`: 2 vCPU, 1 GB RAM, 40 GB SSD, 1 TB/month transfer, Ubuntu 24.04) in `ap-south-1a` (Mumbai), with a 1 GB swapfile.
- **Static IP:** Lightsail Static IP `sollu-ip` (`3.7.205.227`, origin DNS `ec2-3-7-205-227.ap-south-1.compute.amazonaws.com`), bound to container port `80 -> 3000`.
- **HTTPS & CDN:** Amazon CloudFront distribution `E318Z7P3EKHO99` (`https://d12sh6jpizx776.cloudfront.net`)
  - Redirects HTTP to HTTPS (required for browser microphone access).
  - Caches Vite's hashed `/assets/*` bundles at edge (`Managed-CachingOptimized`).
  - Passes `/`, `/demo/*`, and `/api/*` directly to origin with caching disabled (`Managed-CachingDisabled` + `Managed-AllViewerExceptHostHeader`, all HTTP methods `GET/POST/PUT/PATCH/DELETE/OPTIONS/HEAD`, 60 s origin read timeout) so new deploys go live immediately without invalidation and audio uploads (`POST /api/stt`) work unmodified.
- **AWS Profile:** `aisgp-admin` (assumes `arn:aws:iam::330599756236:role/rewind-terraform-apply`).

### Why Lightsail Instance + CloudFront instead of Lightsail Container Service?

`aws lightsail create-container-service --service-name sollu --power nano --scale 1 --region ap-south-1 --profile aisgp-admin` failed with:

> `InvalidInputException: Sorry, you've either reached or will exceed your maximum limit of Lightsail Container Services.`

Account `330599756236` has 0 existing container services across all regions (quota = 0 without an AWS Support increase), and the `rewind-terraform-apply` IAM role does not grant `apprunner:*`. A Lightsail `micro_3_1` instance + CloudFront uses the same AWS-native HTTPS pattern already used in this account, costs the **exact same $7.00/month** as Lightsail Container Service `nano`, and gives **2× RAM (1 GB vs 0.5 GB)** and **8× vCPU (2 vs 0.25)** with ~10-second redeploys.

## Monthly Cost

| Resource | Plan / Tier | Monthly Cost |
|---|---|---|
| Lightsail instance `sollu` (`ap-south-1`) | `micro_3_1` (2 vCPU, 1 GB RAM, 40 GB SSD, 1 TB transfer) | **$7.00 / mo** |
| Lightsail Static IP `sollu-ip` | Free while attached to a running instance | **$0.00 / mo** |
| CloudFront distribution `E318Z7P3EKHO99` | Always Free tier (1 TB transfer + 10M requests/mo across all PoPs) | **$0.00 / mo** |
| **Total** | | **$7.00 / mo** |

## Redeploying

The public URL (`https://d12sh6jpizx776.cloudfront.net`) stays stable across every redeploy. `deploy/lightsail.sh` mints ephemeral SSH credentials via `aws lightsail get-instance-access-details`, syncs the current checkout, builds natively for `linux/amd64` on the instance (using Docker layer cache), restarts the container, and verifies `/api/health`.

### Redeploy code only (keeps existing server env vars)

```bash
./deploy/lightsail.sh
```

### Redeploy with API keys from a local `.env` file

Values are parsed locally and piped directly over SSH into `/opt/sollu/env/sollu.env` (`chmod 600`); secrets are never printed or committed.

```bash
./deploy/lightsail.sh --env-file .env
```

### Wipe server env vars (boot with no keys)

```bash
./deploy/lightsail.sh --clear-env
```

### Override AWS profile / region

```bash
./deploy/lightsail.sh --profile aisgp-admin --region ap-south-1
```

## Teardown (after the hackathon)

To stop all billing ($7/mo -> $0/mo):

```bash
# 1. Delete the Lightsail instance (stops the $7/mo charge immediately)
aws lightsail delete-instance \
  --instance-name sollu \
  --region ap-south-1 \
  --profile aisgp-admin

# 2. Release the Static IP (unattached static IPs cost ~$3.60/mo if left behind)
aws lightsail release-static-ip \
  --static-ip-name sollu-ip \
  --region ap-south-1 \
  --profile aisgp-admin
```

Optional: disable and delete CloudFront distribution `E318Z7P3EKHO99` in the AWS CloudFront Console (the `aisgp-admin` role does not include `cloudfront:UpdateDistribution` / `cloudfront:DeleteDistribution`, and an unused CloudFront distribution costs **$0.00/mo**).

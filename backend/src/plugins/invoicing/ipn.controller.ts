import {
  Body,
  Controller,
  ForbiddenException,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import type { RequestContext } from "@vendure/core";
import { Logger } from "@vendure/core";
import { SZAMLAZZ_IPN_CONFIG, type SzamlazzIpnConfig } from "./ipn-config";
import { LOG_CONTEXT, SzamlazzPaymentsService } from "./szamlazz-payments.service";

/**
 * The Számlázz.hu IPN receiver (ADR 0021 §5): `POST /payments/szamlazz/ipn/
 * <token>`. Trust: the URL token (an unset secret leaves the route 404ing —
 * inactive), the sender-IP allowlist, and the re-query as the real check.
 * Any processing failure still answers 200: a non-200 would drop the IPN
 * permanently, and only connection failures are retried by Számlázz.hu.
 */
@Controller("payments/szamlazz")
export class SzamlazzIpnController {
  constructor(
    private readonly payments: SzamlazzPaymentsService,
    @Inject(SZAMLAZZ_IPN_CONFIG) private readonly config: SzamlazzIpnConfig
  ) {}

  @Post("ipn/:token")
  @HttpCode(HttpStatus.OK)
  async ipn(
    @Param("token") token: string,
    @Req() request: RequestContext["req"],
    @Body() body: unknown
  ): Promise<string> {
    if (this.config.mode !== "active" || token !== this.config.token) {
      throw new NotFoundException();
    }

    if (!senderAllowed(request, this.config)) {
      Logger.warn(
        `A Számlázz.hu IPN nem engedélyezett küldőtől érkezett (${senderIpText(request, this.config)}).`,
        LOG_CONTEXT
      );
      throw new ForbiddenException();
    }

    await this.payments.acceptIpn(body).catch((error: unknown) => {
      Logger.error(
        `A Számlázz.hu IPN feldolgozása meghiúsult (a küldő újrapróbálkozását a 200 mentette meg): ${errorText(error)}`,
        LOG_CONTEXT
      );
    });

    return "ok";
  }
}

/** The header is explicit and configurable; unset, the socket IP decides. */
function senderAllowed(
  request: RequestContext["req"],
  config: { ipHeader?: string; allowedIps: string[] }
): boolean {
  return senderIpCandidates(request, config).some((ip) => config.allowedIps.includes(ip));
}

function senderIpCandidates(
  request: RequestContext["req"],
  config: { ipHeader?: string }
): string[] {
  const candidates: string[] = [];

  if (config.ipHeader !== undefined && request !== undefined) {
    const raw = request.headers[config.ipHeader.toLowerCase()];

    if (typeof raw === "string") {
      candidates.push(...raw.split(",").map((part) => normalizeIp(part.trim())));
    }
  }

  const socket = request?.socket.remoteAddress;

  if (socket !== undefined) {
    candidates.push(normalizeIp(socket));
  }

  return candidates.filter((ip) => ip !== "");
}

/** IPv4-mapped IPv6 sockets (::ffff:a.b.c.d) read as their IPv4 form. */
function normalizeIp(ip: string): string {
  return ip.startsWith("::ffff:") ? ip.slice("::ffff:".length) : ip;
}

function senderIpText(request: RequestContext["req"], config: { ipHeader?: string }): string {
  const candidates = senderIpCandidates(request, config);

  return candidates.length === 0 ? "ismeretlen" : candidates.join(", ");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

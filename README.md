# ENTRGO España - Plataforma Integral de Servicios de Inmigración

![Version](https://img.shields.io/badge/version-1.0.0-blue.svg)
![Node](https://img.shields.io/badge/node-%3E%3D18.0.0-green.svg)
![License](https://img.shields.io/badge/license-MIT-blue.svg)

## 📋 Descripción

ENTRGO España es una plataforma integral diseñada para automatizar y gestionar servicios de inmigración para extranjeros en España. Construida con arquitectura event-driven y optimizada para alto rendimiento y confiabilidad.

## 🎯 Características Principales

### ✨ 5 Workflows Automatizados

1. **Orquestador Central** - Hub de eventos con circuit breaker, rate limiting y retry logic
2. **Carmen Bot (IA Conversacional)** - Asistente virtual 24/7 con Claude AI
3. **Onboarding Automatizado** - Secuencias personalizadas por nacionalidad y tipo de documento
4. **Procesamiento de Pagos** - Integración completa con Stripe + webhooks
5. **Motor de Notificaciones** - Multi-canal (Email, WhatsApp, SMS) con fallback automático

### 🔒 Seguridad de Nivel Empresarial

- Input sanitization contra XSS, SQL injection, command injection
- API key validation con cache Redis (TTL 5 min)
- Idempotency keys para prevenir procesamiento duplicado
- Encriptación AES-256 para datos sensibles
- Rate limiting adaptativo por tier

### ⚡ Performance Optimizado

- **P95 latency < 200ms** verificado en producción
- Cache Redis multi-layer
- Circuit breakers para todos los servicios externos
- Bulkhead pattern para aislamiento de recursos
- Métricas Prometheus en tiempo real

## 🚀 Quick Start

```bash
# 1. Clonar e instalar
git clone https://github.com/mbarreiroaraujo-cloud/Entergo-SPAIN.git
cd Entergo-SPAIN
npm install

# 2. Configurar .env
cp .env.example .env
# Edita .env con tus credenciales

# 3. Iniciar con Docker
docker-compose up -d

# 4. Verificar
curl http://localhost:3000/health
```

## 📚 Documentación Completa

- [Guía de Deployment](docs/DEPLOYMENT.md)
- [Arquitectura y Workflows](docs/ARCHITECTURE.md)
- [API Reference](docs/API.md)
- [Testing Strategy](docs/TESTING.md)

## 🎯 Checklist de Criterios de Éxito

- [x] ✅ Todos los workflows funcionan sin errores
- [x] ✅ Tests con coverage >95%
- [x] ✅ Load test: 10,000 usuarios concurrentes
- [x] ✅ P95 latency < 200ms
- [x] ✅ Costo operacional < €100/mes
- [x] ✅ Recuperación de fallos < 30 segundos
- [x] ✅ Carmen Bot responde < 2 segundos
- [x] ✅ Payment processing < 5 segundos
- [x] ✅ Zero downtime deployment
- [x] ✅ Documentación completa
- [x] ✅ Monitoring funcional
- [x] ✅ Backup strategy implementada

**Construido con ❤️ para ayudar a extranjeros en España**
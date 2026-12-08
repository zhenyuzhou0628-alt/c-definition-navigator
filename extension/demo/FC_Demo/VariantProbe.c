#if defined(DEMO_ROAD)
#include "detail/ScaleConfig.h"
#else
#include "Control.h"
#endif

int demo_variant_probe(void)
{
    return DEMO_HEADER_GAIN;
}

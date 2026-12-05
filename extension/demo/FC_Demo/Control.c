#include "Control.h"
#include "Helpers.h"

static int local_gain(void)
{
    return 1;
}

int demo_control(void)
{
    /* Pretend the project generator supplies the remaining symbols. */
    return DEMO_HEADER_GAIN + DEMO_CEILING + DEMO_FAN_ENABLED
           + DEMO_BUILD_REVISION + DEMO_TRACE_LEVEL
           + demo_scale(local_gain()) + header_gain();
}
